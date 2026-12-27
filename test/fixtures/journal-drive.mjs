import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { moveOldCopies } from '../../src/backup-cleanup.mjs';
import { createCloud } from '../../src/cloud.mjs';
import { checkpoint, initialCheckpoint } from '../../src/journal-sync-state.mjs';
import { journalGraph, reconcileJournal } from '../../src/journal-sync-engine.mjs';
import { downloadVersion } from '../../src/linked-photos.mjs';
import { emptyJournal, writer } from '../../src/shared.mjs';
import { create, restore } from '../../src/vault.mjs';
import { mockDrive } from './photo-drive.mjs';

export function memoryDatabase() {
  const databases = new Map();
  let tail = Promise.resolve();
  return {
    photoRows() {
      return [...databases.values()].flatMap(stores=>[...(stores.get('photos')?.values() ?? [])]);
    },
    names: () => [...databases.keys()],
    deleteDatabase(name) { databases.delete(name); return {}; },
    open(name) {
      const request = {};
      queueMicrotask(() => {
        const exists = databases.has(name);
        if (!exists) databases.set(name, new Map());
        const stores = databases.get(name);
        request.result = {
          close() {},
          createObjectStore(key) { stores.set(key, new Map()); },
          transaction() {
            const tasks = [];
            let aborted = false;
            let copy;
            const tx = {
              abort() { aborted = true; },
              objectStore(key) {
                function enqueue(operation) {
                  const result = {};
                  tasks.push(() => {
                    result.result = operation(copy.get(key));
                    result.onsuccess?.();
                  });
                  return result;
                }
                function openCursor() {
                  const result = {};
                  let keys, index = 0;
                  const next = () => tasks.push(() => {
                    const store = copy.get(key), id = (keys ??= [...store.keys()])[index++];
                    result.result = id === undefined ? null : { value: store.get(id), delete: () => store.delete(id), continue: next };
                    result.onsuccess?.();
                  });
                  next();
                  return result;
                }
                return {
                  openCursor,
                  get: id => enqueue(store => store.get(id)),
                  getAll: () => enqueue(store => [...store.values()]),
                  getAllKeys: () => enqueue(store => [...store.keys()]),
                  clear: () => enqueue(store => store.clear()),
                  count: () => enqueue(store => store.size),
                  delete: id => enqueue(store => store.delete(id)),
                  put: (value, id) => enqueue(store => store.set(id, structuredClone(value))),
                  add: value => enqueue(store => {
                    assert.ok(!store.has(value.key));
                    store.set(value.key, structuredClone(value));
                  }),
                };
              },
            };
            tail = tail.then(() => {
              copy = structuredClone(stores);
              for (const action of tasks) {
                if (aborted) break;
                action();
              }
              if (aborted) tx.onabort?.();
              else {
                for (const [key, value] of copy) stores.set(key, value);
                tx.oncomplete?.();
              }
            });
            return tx;
          },
        };
        if (!exists) request.onupgradeneeded?.();
        request.onsuccess();
      });
      return request;
    },
  };
}

export const password = 'Fictional journal password';
export const jpeg = () => new Blob([Uint8Array.of(255, 216, 255, 217)], { type: 'image/jpeg' });
export const session = (day, notes) => ({
  id: crypto.randomUUID(), date: '2026-11-' + day, created: Date.UTC(2026, 10, Number(day)),
  condition: 'dry', notes, photos: { front: { id: crypto.randomUUID(), blob: jpeg() } },
});
export const binary = 'application/octet-stream';
export const signal = () => new AbortController().signal;
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const owner = { token: 'fictional-token', accountId: 'fictional-id', email: 'fictional@example.invalid',
  expires: Date.now() + 600_000 };

export function simulatedDrive({ beforeMultipart, afterMultipart } = {}) {
  const files = new Map();
  const folders = new Map();
  const puts = [];
  const requests = [];
  const uploads = new Map();
  const unavailable = new Set();
  let reserved = 0, loseNext = false, failAuth = false;
  let changeOnFolderRead, denyFolder = false;
  const folderType = 'application/vnd.google-apps.folder';
  const rootId = 'fixture-my-drive';
  const publisher = { id: 'publisher', name: 'OpenDoers', parents: [rootId], mimeType: folderType,
    appProperties: { 'hair-stills': 'publisher-folder-v1' },
    ownedByMe: true, shared: false, trashed: false };
  folders.set(publisher.id, publisher);
  const notes = [], refuseTrash = new Set();
  const renames = [];
  let refuseRestore = false, renameFails = '';
  // A trashed folder also marks everything inside it as trashed.
  function merge(folder, change) {
    for (const [key, value] of Object.entries(change)) {
      if (value === null) delete folder.appProperties[key];
      else folder.appProperties[key] = value;
    }
  }
  function trashed(file) {
    for (let item = file; item; item = folders.get(item.parents[0])) if (item.trashed) return true;
    return false;
  }
  const metadata = ({bytes,...file}) => ({ ...file, trashed: trashed(file) });
  function save(file, bytes) {
    const entry = { ...file, bytes, ownedByMe: true, shared: false, trashed: false,
      createdTime: new Date(1000 * reserved).toISOString(), size: String(bytes.length), sha256Checksum: hash(bytes) };
    assert.equal(file.mimeType, binary);
    assert.equal(file.parents.length, 1);
    const folder = folders.get(file.parents[0]);
    const app = folders.get(folder.parents[0]);
    const publisher = folders.get(app?.parents[0]);
    assert.equal(folder.appProperties['hair-stills'], 'journal-folder-v2');
    assert.ok([publisher, app, folder].filter(Boolean).every(item => item.shared === false && item.ownedByMe === true));
    assert.equal(file.appProperties['hair-stills'], 'journal-snapshot-v1');
    assert.equal(file.name, file.appProperties.linkedDigest ?
      `Hair Stills encrypted index ${file.appProperties.revision}.hair-index` :
      `Hair Stills encrypted journal ${file.appProperties.revision}.hair-stills`);
    assert.ok(!files.has(file.id), 'reserved IDs cannot create a duplicate version');
    assert.ok(!bytes.includes('Fictional check-in'), 'only encrypted journal bytes leave the browser');
    files.set(file.id, entry);
    return entry;
  }
  async function request(target, options) {
    const url = new URL(target);
    const method = options.method ?? 'GET';
    const { pathname, searchParams } = url;
    const id = pathname.split('/').at(-1);
    requests.push({ method, pathname, id, ...(searchParams.get('alt') === 'media' ? { media: true } : {}) });
    assert.equal(options.headers.Authorization, 'Bearer fictional-token');
    options.signal.throwIfAborted();
    if (failAuth) return new Response('', { status: 401 });
    if (id === 'generateIds') return Response.json({ ids: ['reserved-' + ++reserved] });
    if (searchParams.has('q')) {
      const query = searchParams.get('q');
      const wanted = query.startsWith('trashed = true');
      if (query.includes('journal-deleted-v1')) {
        return Response.json({ files: notes.filter(file => file.appProperties['hair-stills'] === 'journal-deleted-v1' &&
          (query.includes(file.appProperties.journalId) || (query.includes("key='whole'") && file.appProperties.whole)) &&
          (!query.startsWith('trashed') || Boolean(file.trashed) === wanted)) });
      }
      if (query.includes(folderType) || query.includes('-folder-v')) {
        if (changeOnFolderRead && query.includes(' or ') && query.includes("name = 'OpenDoers'")) {
          Object.assign(folders.get('publisher'), changeOnFolderRead);
          changeOnFolderRead = undefined;
        }
        const queries = query.split(' or ').map(part => {
          const name = part.match(/name = '([^']+)'/)?.[1];
          const parent = part.match(/'([^']+)' in parents/)?.[1];
          const marker = part.match(/key='hair-stills' and value='([^']+)'/)?.[1];
          return folder => (!name || folder.name === name) &&
            (!parent || folder.parents.includes(parent === 'root' ? rootId : parent)) &&
            (!marker || folder.appProperties?.['hair-stills'] === marker);
        });
        return Response.json({ files: [...folders.values()].filter(folder =>
          trashed(folder) === wanted && queries.some(matches => matches(folder))).map(metadata) });
      }
      const journalId = query.match(/key='journalId' and value='([^']+)'/)?.[1];
      return Response.json({ files: [...files.values()].filter(file =>
        trashed(file) === wanted && !unavailable.has(file.id) && (!journalId || file.appProperties.journalId === journalId),
      ).map(metadata) });
    }
    if (method === 'GET') {
      if (folders.has(id)) {
        const folder = folders.get(id);
        if (changeOnFolderRead) {
          Object.assign(folder, changeOnFolderRead);
          changeOnFolderRead = undefined;
        }
        return Response.json(metadata(folder));
      }
      if (!files.has(id) || unavailable.has(id)) return new Response('', { status: 404 });
      const file = files.get(id);
      if (searchParams.get('alt') === 'media') {
        return new Response(file.bytes, { headers: { 'Content-Type': binary } });
      }
      return Response.json(metadata(file), {headers:{etag:'"'+file.sha256Checksum+'"'}});
    }
    if (method === 'PATCH' && folders.has(id)) {
      const change = JSON.parse(options.body);
      if (change.appProperties) {
        assert.ok(Object.keys(change.appProperties).every(key => /^(?:latest|setup)-/.test(key)));
        merge(folders.get(id), change.appProperties);
        return Response.json(metadata(folders.get(id)));
      }
      if (change.name) {
        assert.deepEqual(change, { name: 'Hair Stills' });
        renames.push(id);
        if (renameFails === 'before') return new Response('', { status: 403 });
        folders.get(id).name = change.name;
        if (renameFails === 'after') throw Error('Fictional lost reply');
        return Response.json({ id, name: change.name });
      }
      assert.deepEqual(change, { trashed: false });
      if (refuseRestore) return new Response('', { status: 403 });
      folders.get(id).trashed = false;
      return Response.json({ id, trashed: false });
    }
    if (method === 'PATCH' && notes.some(note => note.id === id)) {
      const note = notes.find(note => note.id === id), { trashed, appProperties = {} } = JSON.parse(options.body);
      note.trashed = trashed;
      merge(note, appProperties);
      return Response.json(note);
    }
    if (method === 'PATCH') {
      const file = files.get(id);
      if (refuseTrash.has(id)) return new Response('', { status: 403 });
      if (JSON.parse(options.body).trashed === false) {
        if (refuseRestore) return new Response('', { status: 403 });
        file.trashed = false;
        return Response.json({ id, trashed: false });
      }
      assert.equal(file.trashed,false);
      assert.deepEqual(JSON.parse(options.body), {trashed:true});
      file.trashed = true;
      return Response.json(metadata(file));
    }
    if (pathname === '/drive/v3/files' && method === 'POST') {
      const folder = JSON.parse(options.body);
      if (denyFolder === true || denyFolder === folder.name) return new Response('', { status: 403 });
      const marker = { OpenDoers: 'publisher-folder-v1', 'Hair Stills': 'app-folder-v1', Journals: 'journal-folder-v2' }[folder.name];
      assert.ok(marker);
      const appProperties = { 'hair-stills': marker };
      if (folder.name === 'Hair Stills') appProperties.publisherId = folder.parents[0];
      assert.deepEqual(folder, { mimeType: folderType, name: folder.name, parents: [folder.parents[0]], appProperties });
      const id = 'journal-folder-' + (folders.size + 1);
      const entry = { ...folder, id, createdTime: new Date(1000 * folders.size).toISOString(), parents: folder.parents[0] === 'root' ? [rootId] : folder.parents, ownedByMe: true, shared: false, trashed: false };
      folders.set(id, entry);
      return Response.json(entry);
    }
    if (searchParams.get('uploadType') === 'resumable' && method === 'POST') {
      const file = JSON.parse(options.body);
      uploads.set(file.id, { file, parts: [] });
      return new Response('', { headers: {
        location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + file.id,
      } });
    }
    if (method === 'PUT') {
      const transfer = uploads.get(searchParams.get('upload_id'));
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(options.headers['Content-Range']).slice(1).map(Number);
      const [start, end, total] = range;
      const bytes = Buffer.from(await options.body.arrayBuffer());
      assert.equal(bytes.length, end - start + 1);
      assert.equal(start, transfer.parts.reduce((sum, part) => sum + part.length, 0));
      transfer.parts.push(bytes);
      puts.push({ id: transfer.file.id, size: bytes.length });
      if (end + 1 < total) return new Response(null, { status: 308, headers: { range: 'bytes=0-' + end } });
      return Response.json(metadata(save(transfer.file, Buffer.concat(transfer.parts))));
    }
    assert.equal(searchParams.get('uploadType'), 'multipart');
    const boundary = options.headers['Content-Type'].split('boundary=')[1];
    const buffer = Buffer.from(await options.body.arrayBuffer());
    const jsonStart = buffer.indexOf('\r\n\r\n') + 4;
    const mediaBoundary = buffer.indexOf('\r\n--' + boundary, jsonStart);
    const file = JSON.parse(buffer.subarray(jsonStart, mediaBoundary));
    const mediaStart = buffer.indexOf('\r\n\r\n', mediaBoundary) + 4;
    const mediaEnd = buffer.indexOf('\r\n--' + boundary, mediaStart);
    if (file.appProperties['hair-stills'] === 'journal-deleted-v1') {
      assert.deepEqual([file.mimeType, file.parents], ['text/plain', ['root']]);
      const entry = { id: 'note-' + notes.length, ...file, createdTime: new Date().toISOString(), ownedByMe: true, shared: false, trashed: false };
      notes.push(entry);
      return Response.json(entry);
    }
    puts.push({ id: file.id, size: mediaEnd - mediaStart });
    beforeMultipart?.(file);
    const entry = save(file, buffer.subarray(mediaStart, mediaEnd));
    if (afterMultipart) await afterMultipart(entry);
    if (loseNext) {
      loseNext = false;
      unavailable.add(entry.id);
      throw new Error('Fictional upload acknowledgment lost');
    }
    return Response.json(metadata(entry));
  }
  return {
    files, folders, puts, requests, notes, refuseTrash,
    renames, failRename: value => { renameFails = value; },
    refuseRestore: value => { refuseRestore = value; },
    // Deleting a folder for good also deletes everything inside it.
    removeFolder(id) {
      for (const folder of [...folders.values()]) if (folder.parents[0] === id) this.removeFolder(folder.id);
      for (const file of [...files.values()]) if (file.parents[0] === id) files.delete(file.id);
      folders.delete(id);
    },
    denyFolder: value => { denyFolder = value; },
    changeOnFolderRead: change => { changeOnFolderRead = change; },
    api: (token = owner.token, pending = signal()) => createCloud(token, pending, request),
    interrupt: () => { loseNext = true; },
    recover: id => id ? unavailable.delete(id) : unavailable.clear(),
    expire: () => { failAuth = true; },
  };
}

export async function device(vault, database, cloud, start) {
  const persistence = checkpoint(vault.journalId, database);
  if (start !== undefined) {
    await persistence.write(null, initialCheckpoint(owner.accountId, start, start ? vault.revision : null));
  }
  const store = writer(vault, vault.journal, () => true);
  return {
    vault, store, persistence,
    async sync(resolve, overrides = {}) {
      return reconcileJournal({ vault, store, api: cloud.api(), persistence, state: await persistence.read(),
        signal: signal(), progress() {}, onRemoteChange() {}, resolve, ...overrides });
    },
  };
}

export const notes = item => item.store.get().sessions.map(row => row.notes).sort();

export async function setup(...rows) {
  const cloud = simulatedDrive();
  const journal = emptyJournal();
  journal.sessions.push(...rows);
  const database = globalThis.indexedDB = memoryDatabase();
  const first = await device(await create(password, journal), database, cloud, null);
  assert.equal((await first.sync()).kind, 'synced');
  return { cloud, first };
}
export async function join(cloud, id) {
  const { heads } = await journalGraph(cloud.api(), id);
  assert.equal(heads.length, 1);
  const database = globalThis.indexedDB = memoryDatabase();
  return device(await restore(await cloud.api().downloadJournal(heads[0]), password), database, cloud, heads[0].id);
}
export const edit = (item, change) => item.store.update(change);
export const add = (item, day, text) => edit(item, next => { next.sessions.push(session(day, text)); });
export async function settle(...items) {
  for (let i = 0; i < 8; i++) {
    const kinds = [];
    for (const item of items) kinds.push((await item.sync()).kind);
    if (kinds.every(kind => kind === 'synced')) return;
  }
  assert.fail('devices did not settle');
}

export async function linkedFixture(t, { more = 0 } = {}) {
  const db = globalThis.indexedDB = memoryDatabase();
  const cloud = simulatedDrive();
  const photos = mockDrive();
  const jpegAPI = createCloud(owner.token,signal(),photos.request);
  const api = {...cloud.api(), list:jpegAPI.list, download:jpegAPI.download, verifyFile:jpegAPI.verifyFile, photoExists:jpegAPI.photoExists, photoRow:jpegAPI.photoRow, photoFiles:jpegAPI.photoFiles, putBack: async id => { await photos.verify(); return jpegAPI.putBack(id); },
    trashFile: (file, guard) => file.photoId ? jpegAPI.trashFile(file, async () => { await guard(); await photos.verify(); }) :
      cloud.api().trashFile(file, guard),
    upload: (items,guard,...rest) => jpegAPI.upload(items, Object.assign(guard, {
      dispatch: ((send) => start => send(async () => {await photos.verify(); return start();}))(guard.dispatch)
    }), ...rest)};
  const journal = emptyJournal();
  const a = session('01','Fictional note');
  const b = session('02','Fictional note');
  const others = Array.from({length:more}, (_, i) => session(String(i + 3).padStart(2,'0'),'Fictional note'));
  a.created = Date.parse('2026-11-01T23:59:59-05:00');
  for (const row of [a,b,...others]) row.photos.front.blob = new Blob([row.id.repeat(512)],{type:'image/jpeg'});
  journal.sessions.push(a,b,...others);
  const first = await device(await create(password,journal), db, cloud, null);
  t.after(()=>first.vault.close());
  const p = a.photos.front;
  const [existing] = await jpegAPI.upload([{sessionId:a.id,created:a.created,date:a.date,viewId:'front',
    photoId:p.id,blob:p.blob,edge:2560}],photos.verify);
  await first.store.update(next=>{
    next.sessions[0].photos.front.remote = {sourceId:p.id,fileId:existing.fileId,sha256:existing.sha256,preview:false};
  });
  await first.sync();
  await first.store.update(next=>{next.sessions[0].notes='Second version';});
  await first.sync();
  const original = await first.persistence.read();
  const enable = async () => first.persistence.write(original,{...original,publisherId:'publisher',readable:true});
  const measure = async blob => blob.size===4 ? 1024 : 2560;
  const sync = () => first.sync(null, {api,measure,encode:async()=>jpeg()});
  const moveOld = async () => moveOldCopies({api, vault:first.vault, account:owner,
    state:await first.persistence.read(), signal:signal(), measure, verify:async()=>first.vault.assertCurrent(), report(){}});
  // Another device with the same journal and its own browser storage.
  async function join(missing, wanted) {
    const [head] = (await journalGraph(api, first.vault.journalId)).heads;
    const other = globalThis.indexedDB = memoryDatabase();
    const item = await device(await restore(await downloadVersion(api, head, {password,measure,missing,wanted}), password), other, cloud, head.id);
    t.after(()=>item.vault.close());
    const saved = await item.persistence.read();
    await item.persistence.write(saved,{...saved,publisherId:'publisher',readable:true});
    return Object.assign(item,{run:() => item.sync(null,{api,measure,encode:async()=>jpeg()})});
  }
  return {join,db,first,original,enable,api,photos,cloud,sync,moveOld,measure,journal};
}
