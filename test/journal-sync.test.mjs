import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { cleanBackups } from '../src/backup-cleanup.mjs';
import { downloadVersion } from '../src/linked-photos.mjs';
import { earlierBackup, earlierNote, earlierPassword, withPassword } from './fixtures/earlier-journal.mjs';
import { mockDrive } from './fixtures/photo-drive.mjs';
import { createCloud } from '../src/cloud.mjs';
import { createJournalSync } from '../src/sync.mjs';
import { checkpoint, initialCheckpoint } from '../src/journal-sync-state.mjs';
import { describeGraph, journalGraph, mergeJournals, reconcileJournal } from '../src/journal-sync-engine.mjs';
import { create, restore, unlock } from '../src/vault.mjs';
import { eventDate, savedEvent } from '../src/event-date.mjs';
import { archiveRetakes, emptyJournal, removeSession, writer } from '../src/shared.mjs';

function memoryDatabase() {
  const databases = new Map();
  let tail = Promise.resolve();
  return {
    photoRows() {
      return [...databases.values()].flatMap(stores=>[...(stores.get('photos')?.values() ?? [])]);
    },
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
                return {
                  get: id => enqueue(store => store.get(id)),
                  getAll: () => enqueue(store => [...store.values()]),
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

const password = 'Fictional journal password';
const jpeg = () => new Blob([Uint8Array.of(255, 216, 255, 217)], { type: 'image/jpeg' });
const session = (day, notes) => ({
  id: crypto.randomUUID(), date: '2026-11-' + day, created: Date.UTC(2026, 10, Number(day)),
  condition: 'dry', notes, photos: { front: { id: crypto.randomUUID(), blob: jpeg() } },
});
const binary = 'application/octet-stream';
const signal = () => new AbortController().signal;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const owner = { token: 'fictional-token', accountId: 'fictional-id', email: 'fictional@example.invalid',
  expires: Date.now() + 600_000 };

function simulatedDrive({ beforeMultipart, afterMultipart, pickParent } = {}) {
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
  const metadata = ({bytes,...file}) => file;
  function save(file, bytes) {
    const entry = { ...file, bytes, ownedByMe: true, shared: false, trashed: false,
      createdTime: new Date(1000 * reserved).toISOString(), size: String(bytes.length), sha256Checksum: hash(bytes) };
    assert.equal(file.mimeType, binary);
    assert.equal(file.parents.length, 1);
    const folder = folders.get(file.parents[0]);
    const app = folders.get(folder.parents[0]);
    const publisher = folders.get(app.parents[0]);
    assert.deepEqual([publisher.name, app.name, folder.name], ['OpenDoers', 'HairStills', 'Journals']);
    assert.ok([publisher, app, folder].every(item => item.shared === false && item.ownedByMe === true));
    assert.deepEqual(publisher.parents, [rootId]);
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
    requests.push({ method, pathname, id });
    assert.equal(options.headers.Authorization, 'Bearer fictional-token');
    options.signal.throwIfAborted();
    if (failAuth) return new Response('', { status: 401 });
    if (id === 'generateIds') return Response.json({ ids: ['reserved-' + ++reserved] });
    if (searchParams.has('q')) {
      const query = searchParams.get('q');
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
          !folder.trashed && queries.some(matches => matches(folder))) });
      }
      const journalId = query.match(/key='journalId' and value='([^']+)'/)?.[1];
      return Response.json({ files: [...files.values()].filter(file =>
        !file.trashed && !unavailable.has(file.id) && (!journalId || file.appProperties.journalId === journalId),
      ).map(metadata) });
    }
    if (method === 'GET') {
      if (folders.has(id)) {
        const folder = folders.get(id);
        if (changeOnFolderRead) {
          Object.assign(folder, changeOnFolderRead);
          changeOnFolderRead = undefined;
        }
        return Response.json(folder);
      }
      if (!files.has(id) || unavailable.has(id)) return new Response('', { status: 404 });
      const file = files.get(id);
      if (searchParams.get('alt') === 'media') {
        return new Response(file.bytes, { headers: { 'Content-Type': binary } });
      }
      return Response.json(metadata(file), {headers:{etag:'"'+file.sha256Checksum+'"'}});
    }
    if (method === 'PATCH') {
      const file = files.get(id);
      assert.equal(options.headers['If-Match'], '"'+file.sha256Checksum+'"');
      assert.equal(file.trashed,false);
      assert.deepEqual(JSON.parse(options.body), {trashed:true});
      file.trashed = true;
      return Response.json(metadata(file));
    }
    if (pathname === '/drive/v3/files' && method === 'POST') {
      const folder = JSON.parse(options.body);
      if (denyFolder === true || denyFolder === folder.name) return new Response('', { status: 403 });
      const marker = { HairStills: 'app-folder-v1', Journals: 'journal-folder-v2' }[folder.name];
      assert.ok(marker);
      const appProperties = { 'hair-stills': marker };
      if (folder.name === 'HairStills') appProperties.publisherId = folder.parents[0];
      assert.deepEqual(folder, { mimeType: folderType, name: folder.name, parents: [folder.parents[0]], appProperties });
      const id = 'journal-folder-' + (folders.size + 1);
      const entry = { ...folder, id, parents: folder.parents[0] === 'root' ? [rootId] : folder.parents, ownedByMe: true, shared: false, trashed: false };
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
    files, folders, puts, requests,
    denyFolder: value => { denyFolder = value; },
    changeOnFolderRead: change => { changeOnFolderRead = change; },
    api: (token = owner.token, pending = signal()) => createCloud(token, pending, request, pickParent),
    interrupt: () => { loseNext = true; },
    recover: id => id ? unavailable.delete(id) : unavailable.clear(),
    expire: () => { failAuth = true; },
  };
}

async function device(vault, database, cloud, start) {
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

test('two devices restore encrypted photos, then reconcile non-overlapping edits and an offline deletion', async () => {
  const cloud = simulatedDrive();
  const firstDB = globalThis.indexedDB = memoryDatabase();
  const journal = emptyJournal();
  const a = session('01', 'Fictional check-in A'), b = session('05', 'Fictional check-in B');
  const c = session('09', 'Fictional check-in C');
  journal.sessions.push(a, b, c);
  const first = await device(await create(password, journal), firstDB, cloud, null);
  assert.equal((await first.sync()).kind, 'synced');
  const api = cloud.api();
  const [initial] = await api.listJournals();
  const backup = await api.downloadJournal(initial);

  const secondDB = globalThis.indexedDB = memoryDatabase();
  await assert.rejects(restore(backup, 'wrong fictional password'), { code: 'AUTH' });
  const second = await device(await restore(backup, password), secondDB, cloud, initial.id);
  assert.deepEqual(second.store.get().sessions.map(row => row.id), [a.id, b.id, c.id]);
  assert.deepEqual(new Uint8Array(await second.store.get().sessions[0].photos.front.blob.arrayBuffer()), Uint8Array.of(255, 216, 255, 217));

  await first.store.update(next => { next.sessions = next.sessions.filter(item => item.id !== a.id); });
  await second.store.update(next => {
    next.sessions = next.sessions.filter(item => item.id !== c.id);
    next.sessions[1].notes = 'Updated fictional note';
  });
  assert.equal((await first.sync()).kind, 'synced');
  assert.equal((await second.sync()).kind, 'again');
  assert.equal((await first.sync()).kind, 'synced');
  assert.equal((await second.sync()).kind, 'synced');
  for (const journal of [first.store.get(), second.store.get()]) {
    assert.deepEqual(journal.sessions.map(row => row.id), [b.id]);
    assert.equal(journal.sessions[0].notes, 'Updated fictional note');
  }
  assert.equal(cloud.puts.length, 4);
  assert.equal([...cloud.files.values()].at(-1).appProperties.parent2?.startsWith('reserved-'), true);
  first.vault.close();
  second.vault.close();
});

test('a dated event survives sync, a backup restore and an edit on another device', async () => {
  const cloud = simulatedDrive();
  const firstDB = globalThis.indexedDB = memoryDatabase();
  const journal = emptyJournal();
  const row = session('01', 'Fictional check-in');
  const plain = { type: 'cut', note: 'Trim' };
  const dated = savedEvent({ type: 'routine', note: 'New shampoo', date: '2025-12-24' }, row);
  row.events = [plain, dated];
  journal.sessions.push(row);
  const first = await device(await create(password, journal), firstDB, cloud, null);
  assert.equal((await first.sync()).kind, 'synced');
  const api = cloud.api();
  const [initial] = await api.listJournals();
  const secondDB = globalThis.indexedDB = memoryDatabase();
  const second = await device(await restore(await api.downloadJournal(initial), password), secondDB, cloud, initial.id);
  assert.deepEqual(second.store.get().sessions[0].events, [plain, dated]);
  await second.store.update(next => { next.sessions[0].notes = 'Edited elsewhere'; });
  assert.equal((await second.sync()).kind, 'synced');
  assert.equal((await first.sync()).kind, 'synced');
  const [saved] = first.store.get().sessions;
  assert.equal(saved.notes, 'Edited elsewhere');
  assert.equal(eventDate(saved.events[1], saved), '2025-12-24');
  first.vault.close();
  second.vault.close();
});

test('a conflicting delete and edit stay separate until a current version is explicitly chosen', async () => {
  const cloud = simulatedDrive();
  const firstDB = globalThis.indexedDB = memoryDatabase();
  const journal = emptyJournal();
  journal.sessions.push(session('10', 'Fictional check-in'));
  const first = await device(await create(password, journal), firstDB, cloud, null);
  await first.sync();
  const [initial] = await cloud.api().listJournals();

  const secondDB = globalThis.indexedDB = memoryDatabase();
  const second = await device(await restore(await cloud.api().downloadJournal(initial), password), secondDB, cloud, initial.id);
  await first.store.update(next => { next.sessions = []; });
  await second.store.update(next => { next.sessions[0].notes = 'Conflicting offline note'; });
  await first.sync();
  const conflict = await second.sync();
  assert.equal(conflict.kind, 'conflict');
  assert.deepEqual(conflict.choices.map(choice => choice.count), [1, 0]);
  assert.equal(second.store.get().sessions[0].notes, 'Conflicting offline note');

  const { file } = conflict.choices[1];
  await assert.rejects(second.sync({ id: file.id, parents: ['old', file.id], revision: conflict.revision }), { code: 'LOCAL_EDIT' });
  assert.equal((await second.sync({ id: file.id, parents: conflict.parents, revision: conflict.revision })).kind, 'again');
  await first.sync();
  assert.deepEqual(first.store.get().sessions, []);
  assert.deepEqual(second.store.get().sessions, []);
  const historical = await cloud.api().downloadJournal(conflict.choices[0].file);
  assert.equal((await second.vault.readBackup(historical)).sessions[0].notes, 'Conflicting offline note');
  first.vault.close();
  second.vault.close();
});

test('a lost write reply persists the encrypted checkpoint and a reopen confirms the reserved ID', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const first = await device(await create(password, emptyJournal()), database, cloud, null);
  cloud.interrupt();
  await assert.rejects(first.sync(), { code: 'REQUEST_FAILED' });
  const pending = (await first.persistence.read()).pending;
  assert.equal(pending.record.id, cloud.puts[0].id);
  assert.equal(pending.blob.type, binary);
  first.vault.close();

  cloud.recover();
  const reopened = await device(await unlock(password), database, cloud);
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.deepEqual(cloud.puts.map(row => row.id), [pending.record.id]);
  assert.equal(cloud.folders.size, 3);
  const state = await reopened.persistence.read();
  assert.equal(state.pending, null);
  assert.equal(state.head, pending.record.id);
  assert.equal(JSON.stringify(state).includes(owner.token), false);
  reopened.vault.close();
});

test('expired and different accounts send nothing and JPEG progress survives a page leaving', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const vault = await create(password, emptyJournal());
  const local = await device(vault, database, cloud, null);
  const drive = {};
  const engine = createJournalSync({ vault, store: local.store, drive,
    signal: signal(), persistence: local.persistence, connect: cloud.api });
  try {
    await assert.rejects(engine.connected({ ...owner, token: 'another-token', accountId: 'other-account' }), { code: 'ACCOUNT' });
    assert.equal(cloud.requests.length, 0);
    await engine.connected(owner);
    const page = new AbortController();
    let started = false;
    engine.subscribe(() => { started ||= engine.read().photoBusy; }, page.signal);
    const transfer = engine.photoTransfer('Preparing photo…', async (ctx, pending, report, current) => {
      assert.equal(current.accountId, owner.accountId);
      page.abort();
      await ctx.assertCurrent();
      pending.throwIfAborted();
      await ctx.update(next => { next.prefs.quality = 'compact'; });
      report('One JPEG confirmed.');
      return 'Photo transfer finished.';
    });
    await transfer;
    assert.equal(started, true);
    assert.equal(engine.read().photoStatus, 'Photo transfer finished.');
    assert.equal(local.store.get().prefs.quality, 'compact');
    cloud.expire();
    await engine.run();
    assert.equal(engine.read().result.kind, 'reconnect');
    assert.equal(drive.connection, null);
    assert.equal(cloud.puts.length, 0);
  } finally {
    engine.close();
    vault.close();
  }
});

test('Drive transfers an encrypted snapshot above the multipart threshold in checked chunks', async () => {
  const cloud = simulatedDrive();
  const api = cloud.api();
  const encrypted = new Uint8Array(9 * 1024 * 1024);
  encrypted[0] = 42;
  const blob = new Blob([encrypted], { type: binary });
  const record = { id: await api.reserveJournalId(), journalId: 'a'.repeat(32),
    size: blob.size, sha256: hash(encrypted), revision: crypto.randomUUID(), parents: [] };
  const progress = [];
  const entry = await api.publishJournal(record, blob, async () => {}, sent => progress.push(sent));
  assert.deepEqual(cloud.puts.map(p => p.size), [8 * 1024 * 1024, 1024 * 1024]);
  assert.deepEqual(progress, [8 * 1024 * 1024, 9 * 1024 * 1024]);
  assert.equal((await api.downloadJournal(entry)).size, blob.size);
  assert.deepEqual((await api.listJournals(record.journalId)).map(row => row.id), [record.id]);
  const stored = cloud.files.get(entry.id);
  stored.sha256Checksum = '0'.repeat(64);
  await assert.rejects(api.listJournals(record.journalId), { code: 'JOURNAL_REMOTE' });
  stored.sha256Checksum = entry.sha256;
  stored.shared = true;
  await assert.rejects(api.downloadJournal(entry), { code: 'JOURNAL_REMOTE' });
});

test('draft changes stay local and discarding an unchanged draft produces no new snapshot', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    const initialCalls = cloud.requests.length;
    await local.store.update(next => { next.draft = session('11', 'Unfinished fictional draft'); });
    assert.equal((await local.sync()).kind, 'draft');
    assert.equal(cloud.requests.length, initialCalls);
    await local.store.update(next => { next.draft = null; });
    assert.equal((await local.sync()).kind, 'synced');
    assert.equal(cloud.puts.length, 1);
    assert.ok(cloud.requests.slice(initialCalls).every(row => row.method === 'GET' && row.id !== 'generateIds'));
    assert.equal((await local.persistence.read()).revision, local.vault.revision);
  } finally {
    local.vault.close();
  }
});

test('a missing confirmed Drive version stops even a pending upload from recreating the journal', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    const current = await local.persistence.read();
    await local.store.update(next => { next.sessions.push(session('08', 'Fictional check-in')); });
    cloud.interrupt();
    await assert.rejects(local.sync(), { code: 'REQUEST_FAILED' });
    const interrupted = await local.persistence.read();
    assert.ok(interrupted.pending);
    cloud.files.delete(current.head);
    cloud.files.delete(interrupted.pending.record.id);
    cloud.recover();
    await assert.rejects(local.sync(), { code: 'MISSING_VERSION' });
    assert.equal(cloud.puts.length, 2);
    assert.equal(cloud.files.size, 0);
    assert.equal(local.store.get().sessions.length, 1);
  } finally {
    local.vault.close();
  }
});

test('an offline edit survives restart and a second save during its retry needs its own acknowledgment',
  { timeout: 10_000 }, async t => {
    globalThis.indexedDB = memoryDatabase();
    const { locks } = navigator;
    let online = true, rejectUpload = false;
    t.mock.getter(globalThis, 'navigator', () => ({ locks, onLine: online }));
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const replies = new Map();
    function hold(revision) {
      const stored = Promise.withResolvers(), release = Promise.withResolvers();
      replies.set(revision, { stored, release });
      return { stored: stored.promise, acknowledge: release.resolve };
    }
    const cloud = simulatedDrive({
      beforeMultipart() {
        if (rejectUpload) throw new Error('Fictional network outage before commit');
      },
      async afterMultipart(file) {
        const reply = replies.get(file.appProperties.revision);
        if (!reply) return;
        reply.stored.resolve(file.id);
        await reply.release.promise;
      },
    });
    const original = session('01', 'Original note'), second = session('02', 'Another check-in');
    const edited = { ...original, notes: 'Edited offline' };
    const records = journal => journal.sessions.map(({ id, notes, photos }) => [id, notes, photos.front.id]);
    const expected = (...sessions) => records({ sessions });
    const remote = async (vault, id) => records(await vault.readBackup(new Blob([cloud.files.get(id).bytes], { type: binary })));
    function open(vault) {
      const store = writer(vault, vault.journal, () => true);
      const sync = createJournalSync({ vault, store, drive: {}, connect: cloud.api });
      return { vault, store, sync, progress: checkpoint(vault.storageId), close() { sync.close(); vault.close(); } };
    }

    let client = open(await create(password, { ...emptyJournal(), sessions: [original] }));
    try {
      await client.sync.connected(owner);
      await client.sync.configure(true);
      await client.sync.run();
      const base = await client.progress.read();
      assert.equal(client.sync.read().result.kind, 'synced');
      assert.equal(base.revision, client.vault.revision);
      assert.equal(cloud.files.get(base.head).appProperties.revision, base.revision);

      online = false;
      await client.store.update(next => { next.sessions[0].notes = edited.notes; });
      client.sync.changed();
      assert.equal(client.sync.read().result.kind, 'offline');
      const firstRevision = client.vault.revision;
      assert.notEqual(firstRevision, base.revision);
      // The browser reports connectivity before the endpoint can accept writes.
      online = true;
      rejectUpload = true;
      await client.sync.run();
      assert.equal(client.sync.read().result.kind, 'error');
      assert.match(client.sync.read().statusText, /retry automatically/);
      const { pending } = await client.progress.read();
      assert.equal(pending.record.revision, firstRevision);
      assert.equal(pending.dispatched, true);
      assert.equal(cloud.files.size, 1);
      assert.deepEqual(await remote(client.vault, base.head), expected(original));
      client.close();

      online = false;
      const requests = cloud.requests.length;
      client = open(await unlock(password));
      const { store, sync, vault, progress } = client;
      const statuses = [];
      sync.subscribe(() => statuses.push(sync.read().result.kind));
      await sync.connected(owner);
      await sync.run();
      assert.equal(sync.read().result.kind, 'offline');
      assert.equal(cloud.requests.length, requests);
      assert.equal(vault.revision, firstRevision);
      assert.deepEqual(records(store.get()), expected(edited));
      assert.equal((await progress.read()).pending.record.id, pending.record.id);

      online = true;
      rejectUpload = false;
      const first = hold(firstRevision);
      const retry = sync.run();
      assert.equal(await Promise.race([first.stored, retry]), pending.record.id);
      await store.update(next => { next.sessions.push(second); });
      sync.changed();
      assert.equal(sync.read().result.kind, 'waiting');
      const secondRevision = vault.revision;
      assert.notEqual(secondRevision, firstRevision);
      const last = hold(secondRevision);
      first.acknowledge();
      const lastId = await Promise.race([last.stored, retry]);
      const during = await progress.read();
      assert.equal(during.head, pending.record.id);
      assert.equal(during.revision, firstRevision);
      assert.equal(during.pending.record.id, lastId);
      assert.equal(during.pending.record.revision, secondRevision);
      assert.equal(statuses.includes('synced'), false);
      last.acknowledge();
      await retry;
      assert.equal(sync.read().result.kind, 'synced');
      assert.deepEqual(cloud.puts.map(put => put.id), [base.head, pending.record.id, pending.record.id, lastId]);
      assert.deepEqual([...cloud.files.values()].map(file => [file.id, file.appProperties.revision, file.appProperties.parent1]), [
        [base.head, base.revision, undefined], [pending.record.id, firstRevision, base.head],
        [lastId, secondRevision, pending.record.id],
      ]);
      assert.deepEqual(await remote(vault, pending.record.id), expected(edited));
      assert.deepEqual(await remote(vault, lastId), expected(edited, second));
      client.close();

      client = open(await unlock(password));
      const final = await client.progress.read();
      assert.equal(final.head, lastId);
      assert.equal(final.pending, null);
      assert.equal(final.revision, secondRevision);
      assert.equal(client.vault.revision, secondRevision);
      assert.deepEqual(records(client.store.get()), expected(edited, second));
      await client.sync.connected(owner);
      await client.sync.run();
      assert.equal(client.sync.read().result.kind, 'synced');
      assert.equal(cloud.puts.length, 4);
    } finally {
      for (const reply of replies.values()) reply.release.resolve();
      client.close();
    }
  });

test('pending status appears immediately and a saved edit during upload waits for its own confirmation', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  await local.sync();
  const drive = { connection: owner };
  let start, resume;
  const began = new Promise(resolve => { start = resolve; });
  const continueUpload = new Promise(resolve => { resume = resolve; });
  const connect = (...args) => {
    const api = cloud.api(...args);
    return { ...api, async publishJournal(...input) {
      const saved = await api.publishJournal(...input);
      start();
      await continueUpload;
      return saved;
    } };
  };
  const engine = createJournalSync({ vault: local.vault, store: local.store, drive,
    persistence: local.persistence, connect, signal: signal() });
  try {
    await engine.run();
    assert.equal(engine.read().result.kind, 'synced');
    await local.store.update(next => { next.prefs.quality = 'compact'; });
    engine.changed();
    assert.equal(engine.read().result.kind, 'waiting');
    const firstWrite = engine.run();
    await began;
    await local.store.update(next => { next.prefs.quality = 'detail'; });
    engine.changed();
    assert.equal(engine.read().result.kind, 'waiting');
    resume();
    await firstWrite;
    assert.equal(engine.read().result.kind, 'waiting');
    assert.equal(cloud.puts.length, 2);
    await engine.run();
    assert.equal(engine.read().result.kind, 'synced');
    assert.equal(cloud.puts.length, 3);
    assert.equal(engine.read().inventory.count, 3);
    assert.equal(engine.read().inventory.bytes, [...cloud.files.values()].reduce((sum, file) => sum + Number(file.size), 0));
  } finally {
    engine.close();
    local.vault.close();
  }
});

test('revoked consent in shared storage interrupts a stale tab before it uploads', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    const api = cloud.api();
    const state = await local.persistence.read();
    await assert.rejects(reconcileJournal({
      vault: local.vault, store: local.store, persistence: local.persistence, state,
      signal: signal(), progress() {}, onRemoteChange() {},
      api: { ...api, async reserveJournalId() {
        await local.persistence.write(state, { ...state, enabled: false });
        return api.reserveJournalId();
      } },
    }), { code: 'CHECKPOINT_CHANGED' });
    assert.equal(cloud.puts.length, 0);
    assert.equal((await local.persistence.read()).enabled, false);
  } finally {
    local.vault.close();
  }
});

test('equivalent remote heads share the next real edit without a duplicate merge upload', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    const api = cloud.api();
    const [base] = await api.listJournals();
    const blob = await local.vault.backup();
    const first = { ...base, id: await api.reserveJournalId(), parents: [base.id] };
    const second = { ...base, id: await api.reserveJournalId(), parents: [base.id] };
    await api.publishJournal(first, blob, async () => {});
    await api.publishJournal(second, blob, async () => {});
    assert.equal((await local.sync()).kind, 'synced');
    assert.equal(cloud.puts.length, 3);
    await local.store.update(next => { next.prefs.quality = 'compact'; });
    assert.equal((await local.sync()).kind, 'synced');
    const final = [...cloud.files.values()].at(-1);
    assert.deepEqual([final.appProperties.parent1, final.appProperties.parent2].sort(),
      [first.id, second.id].sort());
    assert.equal(cloud.puts.length, 4);
  } finally {
    local.vault.close();
  }
});

test('new versions reuse a private journal folder and older root versions remain readable', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    const [first] = await cloud.api().listJournals();
    const folderId = [...cloud.folders.values()].find(item => item.name === 'Journals').id;
    cloud.files.get(first.id).parents = ['fixture-my-drive'];
    const backup = await cloud.api().downloadJournal(first);
    assert.deepEqual(await local.vault.readBackup(backup), emptyJournal());
    await local.store.update(next => { next.prefs.quality = 'compact'; });
    assert.equal((await local.sync()).kind, 'synced');
    assert.equal(cloud.folders.size, 3);
    const versions = await cloud.api().listJournals(local.vault.journalId);
    assert.equal(versions.length, 2);
    assert.deepEqual(cloud.files.get(versions.find(file => file.id !== first.id).id).parents, [folderId]);
  } finally {
    local.vault.close();
  }
});

test('a partial directory setup leaves the legacy journal recoverable and retries without duplicating versions', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, pairOfSessions()), db, cloud, null);
  try {
    await local.sync();
    const [first] = await cloud.api().listJournals();
    const previous = cloud.files.get(first.id);
    const publisher = cloud.folders.get('publisher');
    cloud.folders.clear();
    cloud.folders.set('old', {
      id: 'old', name: 'Hair Stills Journals', parents: ['fixture-my-drive'],
      appProperties: { 'hair-stills': 'journal-folder-v1' }, mimeType: 'application/vnd.google-apps.folder',
      ownedByMe: true, shared: false, trashed: false,
    });
    cloud.folders.set(publisher.id, publisher);
    previous.parents = ['old'];
    const original = structuredClone(previous);
    await local.store.update(next => { next.sessions.pop(); next.prefs.quality = 'compact'; });
    cloud.denyFolder('Journals');
    await assert.rejects(local.sync(), { status: 403 });
    assert.equal((await local.persistence.read()).pending.dispatched, false);
    assert.equal((await cloud.api().discoverJournals()).files.length, 1);
    assert.equal((await local.vault.readBackup(await cloud.api().downloadJournal(first))).sessions.length, 2);
    cloud.denyFolder(false);
    for (let i = 0; i < 2; i++) assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual([...cloud.folders.values()].map(item => item.name),
      ['Hair Stills Journals', 'OpenDoers', 'HairStills', 'Journals']);
    assert.deepEqual(structuredClone(previous), original);
    assert.deepEqual(await savedCounts(cloud, local.vault), [2, 1]);
    assert.equal([...cloud.files.values()].at(-1).appProperties.parent1, first.id);
  } finally {
    local.vault.close();
  }
});

test('rejects a shared or moved journal folder before writing encrypted bytes', async () => {
  for (const change of [{ shared: true }, { parents: ['fixture-other-folder'] }]) {
    const cloud = simulatedDrive();
    const database = globalThis.indexedDB = memoryDatabase();
    const local = await device(await create(password, emptyJournal()), database, cloud, null);
    try {
      await local.sync();
      await local.store.update(next => { next.prefs.quality = 'compact'; });
      // Change the folder after a safe listing and before the write check.
      cloud.changeOnFolderRead(change);
      await assert.rejects(local.sync(), { code: 'JOURNAL_FOLDER' });
      await assert.rejects(local.sync(), { code: 'JOURNAL_FOLDER' });
      assert.equal(cloud.puts.length, 1);
      assert.equal(cloud.folders.size, 3);
      assert.ok((await local.persistence.read()).pending);
    } finally {
      local.vault.close();
    }
  }
});

for (const interruptedAt of ['after installing the merge', 'while preparing the merge upload', 'before sending the merge']) {
  test('a saved revert after interruption ' + interruptedAt + ' stays reverted on both devices', async () => {
    const cloud = simulatedDrive();
    const firstDB = globalThis.indexedDB = memoryDatabase();
    const journal = emptyJournal();
    journal.sessions.push(session('01', 'Original first note'), session('05', 'Original second note'));
    const first = await device(await create(password, journal), firstDB, cloud, null);
    await first.sync();
    const [base] = await cloud.api().listJournals();
    const secondDB = globalThis.indexedDB = memoryDatabase();
    const second = await device(await restore(await cloud.api().downloadJournal(base), password), secondDB, cloud, base.id);
    await first.store.update(next => { next.sessions[0].notes = 'First device edit'; });
    await second.store.update(next => { next.sessions[1].notes = 'Second device edit'; });
    await first.sync();

    const stop = () => { throw new Error('Fictional interruption after merge'); };
    const interrupted = interruptedAt === 'after installing the merge' ?
      { onRemoteChange: stop } : interruptedAt === 'before sending the merge' ? {
        api: { ...cloud.api(), publishJournal(...args) {
          if (second.vault.syncMarker) stop();
          return cloud.api().publishJournal(...args);
        } },
      } : {
        api: { ...cloud.api(), async reserveJournalId() {
          if (second.vault.syncMarker) stop();
          return cloud.api().reserveJournalId();
        } },
      };
    await assert.rejects(second.sync(undefined, interrupted), /Fictional interruption after merge/);
    const saved = await second.persistence.read();
    const parents = saved.applying?.lineage.parents ?? saved.mergeParents;
    if (interruptedAt === 'before sending the merge') assert.deepEqual(saved.pending.record.parents, parents);
    else assert.equal(saved.pending, null);
    assert.equal(parents.length, 2);
    assert.equal(second.store.get().sessions[0].notes, 'First device edit');
    assert.equal(JSON.stringify(saved).includes('First device edit'), false);
    const marker = second.vault.syncMarker;
    second.vault.close();

    const reopened = await device(await unlock(password), secondDB, cloud);
    await reopened.store.update(next => { next.sessions[0].notes = 'Original first note'; });
    assert.equal(reopened.vault.syncMarker, marker);
    assert.equal((await reopened.sync()).kind, 'again');
    assert.equal((await reopened.sync()).kind, 'synced');
    assert.equal((await first.sync()).kind, 'synced');
    assert.equal(cloud.puts.length, 4);
    const latest = [...cloud.files.values()].at(-1);
    assert.deepEqual([latest.appProperties.parent1, latest.appProperties.parent2], parents);
    for (const store of [first.store, reopened.store]) {
      assert.deepEqual(store.get().sessions.map(item => item.notes), ['Original first note', 'Second device edit']);
    }
    first.vault.close();
    reopened.vault.close();
  });
}

test('a saved revert after an interrupted remote pull uses the installed Drive version as its parent', async () => {
  const cloud = simulatedDrive();
  const firstDB = globalThis.indexedDB = memoryDatabase();
  const journal = emptyJournal();
  journal.sessions.push(session('01', 'Previous note'));
  const first = await device(await create(password, journal), firstDB, cloud, null);
  await first.sync();
  const [base] = await cloud.api().listJournals();
  const secondDB = globalThis.indexedDB = memoryDatabase();
  const second = await device(await restore(await cloud.api().downloadJournal(base), password), secondDB, cloud, base.id);
  await first.store.update(next => { next.sessions[0].notes = 'Changed in Drive'; });
  await first.sync();
  const tip = (await first.persistence.read()).head;
  await assert.rejects(second.sync(undefined, { onRemoteChange() { throw new Error('Fictional loss after pull'); } }),
    /Fictional loss after pull/);
  assert.equal((await second.persistence.read()).applying.lineage.head, tip);
  assert.equal(second.store.get().sessions[0].notes, 'Changed in Drive');
  second.vault.close();

  const reopened = await device(await unlock(password), secondDB, cloud);
  await reopened.store.update(next => { next.sessions[0].notes = 'Previous note'; });
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.equal([...cloud.files.values()].at(-1).appProperties.parent1, tip);
  assert.equal((await first.sync()).kind, 'synced');
  assert.equal(first.store.get().sessions[0].notes, 'Previous note');
  first.vault.close();
  reopened.vault.close();
});

test('an apply intent without a committed vault marker cannot become the base for later edits', async () => {
  const cloud = simulatedDrive();
  const firstDB = globalThis.indexedDB = memoryDatabase();
  const journal = emptyJournal();
  journal.sessions.push(session('01', 'Original first note'), session('05', 'Original second note'));
  const first = await device(await create(password, journal), firstDB, cloud, null);
  await first.sync();
  const [base] = await cloud.api().listJournals();
  const secondDB = globalThis.indexedDB = memoryDatabase();
  const second = await device(await restore(await cloud.api().downloadJournal(base), password), secondDB, cloud, base.id);
  await first.store.update(next => { next.sessions[0].notes = 'First device edit'; });
  await first.sync();
  const brokenWriter = { ...second.store, update() { throw new Error('Fictional transaction failure'); } };
  await assert.rejects(second.sync(undefined, { store: brokenWriter }), /Fictional transaction failure/);
  assert.ok((await second.persistence.read()).applying);
  assert.equal(second.vault.syncMarker, null);

  second.vault.close();
  const reopened = await device(await unlock(password), secondDB, cloud);
  await reopened.store.update(next => { next.sessions[1].notes = 'Second device edit'; });
  assert.equal((await reopened.sync()).kind, 'again');
  assert.equal((await first.sync()).kind, 'synced');
  assert.deepEqual(first.store.get().sessions.map(item => item.notes), ['First device edit', 'Second device edit']);
  first.vault.close();
  reopened.vault.close();
});

function failBeforeSend(cloud) {
  return { ...cloud.api(), async publishJournal() {
    throw Object.assign(new Error('Fictional interruption before upload'), { code: 'REQUEST_FAILED' });
  } };
}

async function savedCounts(cloud, vault) {
  const counts = [];
  for (const file of cloud.files.values()) {
    const journal = await vault.readBackup(new Blob([file.bytes], { type: binary }));
    counts.push(journal.sessions.length);
    assert.equal(journal.draft, null);
  }
  return counts;
}

for (const accepted of [false, true]) {
  test('deletion after ' + (accepted ? 'a lost reply' : 'an unsent write') + ' never retransmits the photo', async () => {
    const cloud = simulatedDrive();
    const database = globalThis.indexedDB = memoryDatabase();
    const first = await device(await create(password, emptyJournal()), database, cloud, null);
    await first.sync();
    const base = (await first.persistence.read()).head;
    await first.store.update(next => { next.sessions.push(session('01', 'Fictional check-in')); });
    if (accepted) cloud.interrupt();
    await assert.rejects(first.sync(undefined, accepted ? {} : { api: failBeforeSend(cloud) }), { code: 'REQUEST_FAILED' });
    const { record } = (await first.persistence.read()).pending;
    await first.store.update(next => { next.sessions = []; });
    first.vault.close();
    const local = await device(await unlock(password), database, cloud);
    try {
      cloud.recover();
      const offset = cloud.requests.length;
      const api = cloud.api();
      const attempts = [];
      const step = await local.sync(undefined, { api: { ...api, publishJournal(...args) {
        attempts.push(args[0].id);
        return api.publishJournal(...args);
      } } });
      assert.deepEqual(await savedCounts(cloud, local.vault), accepted ? [0, 1, 0] : [0]);
      assert.equal(cloud.requests[offset].id, record.id);
      assert.ok(!attempts.includes(record.id));
      assert.equal(step.kind, 'synced');
      const state = await local.persistence.read();
      assert.equal(state.pending, null);
      assert.equal(state.revision, local.vault.revision);
      if (accepted) assert.equal(cloud.files.get(state.head).appProperties.parent1, record.id);
      else assert.equal(state.head, base);
    } finally {
      local.vault.close();
    }
  });
}

test('the final transport guard rejects a deletion saved after snapshot preparation', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    await local.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
    const api = cloud.api();
    await assert.rejects(local.sync(undefined, { api: { ...api, async publishJournal(...args) {
      await local.store.update(next => { next.sessions = []; });
      return api.publishJournal(...args);
    } } }), { code: 'LOCAL_EDIT' });
    assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, local.vault), [0]);
  } finally {
    local.vault.close();
  }
});

test('a delayed commit cannot resurrect a deleted photo after a retry saw no file', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    await local.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
    cloud.interrupt();
    await assert.rejects(local.sync(), { code: 'REQUEST_FAILED' });
    const { record } = (await local.persistence.read()).pending;
    await local.store.update(next => { next.sessions = []; });
    assert.equal((await local.sync()).kind, 'again');
    assert.equal((await local.persistence.read()).pending, null);
    assert.equal(cloud.puts.length, 3);
    assert.equal((await local.sync()).kind, 'synced');
    assert.equal([...cloud.files.values()].at(-1).appProperties.supersedes, record.id);
    cloud.recover();
    const api = cloud.api();
    const lagging = { ...api, async listJournals(id) {
      return (await api.listJournals(id)).filter(file => file.id !== record.id);
    } };
    assert.equal((await local.sync(undefined, { api: lagging })).kind, 'synced');
    assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual(local.store.get().sessions, []);
    assert.deepEqual(await savedCounts(cloud, local.vault), [0, 1, 0]);
    assert.equal((await cloud.api().listJournals()).at(-1).supersedes, record.id);
  } finally {
    local.vault.close();
  }
});

test('a mismatched reservation or failed ID lookup keeps pending evidence and blocks writes', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    await local.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
    await assert.rejects(local.sync(undefined, { api: failBeforeSend(cloud) }), { code: 'REQUEST_FAILED' });
    const { record } = (await local.persistence.read()).pending;
    await local.store.update(next => { next.sessions = []; });
    for (const mismatch of [{ revision: crypto.randomUUID() }, { parents: [] }, { sha256: 'a'.repeat(64) }, null]) {
      const api = { ...cloud.api(), async journalFile(id) {
        assert.equal(id, record.id);
        if (!mismatch) throw Object.assign(new Error('Offline'), { code: 'REQUEST_FAILED' });
        return { ...record, ...mismatch };
      } };
      await assert.rejects(local.sync(undefined, { api }), { code: mismatch ? 'JOURNAL_REMOTE' : 'REQUEST_FAILED' });
      assert.deepEqual((await local.persistence.read()).pending.record, record);
      assert.equal(cloud.puts.length, 1);
    }
  } finally {
    local.vault.close();
  }
});

function pairOfSessions() {
  const base = emptyJournal();
  const target = session('08', 'Fictional check-in');
  target.photos.crown = { id: crypto.randomUUID(), blob: jpeg() };
  base.sessions.push(target, session('09', 'Control check-in'));
  return base;
}

test('different fields, readings and retakes on the same check-in merge in either order', () => {
  const base = pairOfSessions();
  const left = structuredClone(base);
  const right = structuredClone(base);
  const [a] = left.sessions, [b] = right.sessions;
  a.notes = 'Changed offline';
  b.events = [{ type: 'cut', note: 'Trim' }];
  a.observations = [{ metric: '21', view: '', value: 0 }];
  b.observations = [{ metric: '25', view: '', value: 2 }];
  a.photos.crown = { id: crypto.randomUUID(), blob: jpeg() };
  b.photos.front = { id: crypto.randomUUID(), blob: jpeg() };
  for (const row of [a, b]) archiveRetakes(base.sessions[0], row);
  const merged = mergeJournals(base, left, right);
  assert.deepEqual(merged, mergeJournals(base, right, left));
  const [row, control] = merged.sessions;
  assert.equal(row.notes, a.notes);
  assert.deepEqual(row.events, b.events);
  assert.deepEqual(row.observations, [...a.observations, ...b.observations]);
  assert.deepEqual(row.photos, { crown: a.photos.crown, front: b.photos.front });
  assert.deepEqual(row.history.map(entry => entry.photo.id).sort(),
    Object.values(base.sessions[0].photos).map(photo => photo.id).sort());
  assert.deepEqual(control, base.sessions[1]);
});

test('delete twice converges and competing values, deleted evidence or changed context require review', () => {
  const base = pairOfSessions();
  const [original, control] = base.sessions;
  const deleted = structuredClone(base);
  removeSession(deleted, original.id);
  const other = structuredClone(deleted);
  other.sessions[0].notes = 'Keep this note';
  for (const [left, right] of [[deleted, other], [other, deleted]]) {
    assert.deepEqual(mergeJournals(base, left, right).sessions, [{ ...control, notes: 'Keep this note' }]);
  }

  function edited(change) {
    const copy = structuredClone(base);
    change(copy.sessions[0], copy);
    return copy;
  }
  function conflict(a, b) {
    assert.equal(mergeJournals(base, a, b), null);
    assert.equal(mergeJournals(base, b, a), null);
  }
  const note = edited(row => { row.notes = 'Morning'; });
  const retake = () => edited(row => {
    row.photos.front = { id: crypto.randomUUID(), blob: jpeg() };
    archiveRetakes(original, row);
  });
  const remove = edited(row => { delete row.photos.front; });
  const reading = value => edited(row => { row.observations = [{ metric: '07', view: 'front', value }]; });
  const report = edited((row, journal) => {
    journal.reports.push({ id: crypto.randomUUID(), created: 1, sessionIds: [row.id],
      photoIds: [row.photos.front.id], text: 'Fictional report' });
  });
  const changedCondition = edited(row => { row.condition = 'wet'; });
  conflict(deleted, note);
  conflict(note, edited(row => { row.notes = 'Evening'; }));
  conflict(reading(0), reading(1));
  conflict(retake(), retake());
  conflict(remove, retake());
  conflict(remove, reading(1));
  conflict(retake(), reading(0));
  conflict(retake(), changedCondition);
  conflict(remove, report);
  conflict(changedCondition, report);
  conflict(deleted, edited((row, journal) => { journal.prefs.baseline = row.id; }));
  assert.deepEqual(mergeJournals(base, report, retake()).reports, report.reports);
});

for (const chosenFirst of [true, false]) {
  test('same-field conflict keeps both versions and converges when the chosen edit synced ' +
      (chosenFirst ? 'first' : 'last'), async () => {
    const cloud = simulatedDrive();
    const db = globalThis.indexedDB = memoryDatabase();
    const a = await device(await create(password, pairOfSessions()), db, cloud, null);
    await a.sync();
    const [base] = await cloud.api().listJournals();
    const db2 = globalThis.indexedDB = memoryDatabase();
    const b = await device(await restore(await cloud.api().downloadJournal(base), password), db2, cloud, base.id);
    await a.store.update(next => { next.sessions[0].notes = 'Morning'; });
    await b.store.update(next => { next.sessions[0].notes = 'Evening'; });
    const [first, second] = chosenFirst ? [a, b] : [b, a];
    await first.sync();
    const result = await second.sync();
    assert.equal(result.kind, 'conflict');
    const versions = new Map();
    for (const { file } of result.choices) {
      const journal = await b.vault.readBackup(await cloud.api().downloadJournal(file));
      versions.set(journal.sessions[0].notes, file.id);
    }
    assert.deepEqual([...versions.keys()].sort(), ['Evening', 'Morning']);
    await second.sync({ id: versions.get('Morning'), parents: result.parents, revision: result.revision });
    for (const local of [first, second]) {
      assert.equal((await local.sync()).kind, 'synced');
      assert.equal(local.store.get().sessions[0].notes, 'Morning');
      local.vault.close();
    }
    globalThis.indexedDB = db2;
    const reopened = await device(await unlock(password), db2, cloud);
    assert.equal((await reopened.sync()).kind, 'synced');
    assert.equal(reopened.store.get().sessions[0].notes, 'Morning');
    assert.equal(cloud.puts.length, 4);
    reopened.vault.close();
  });
}

test('while drafting, pull unrelated check-ins but defer a remote edit or deletion of the source', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const remote = await device(await create(password, pairOfSessions()), db, cloud, null);
  await remote.sync();
  const [base] = await cloud.api().listJournals();
  const db2 = globalThis.indexedDB = memoryDatabase();
  const local = await device(await restore(await cloud.api().downloadJournal(base), password), db2, cloud, base.id);
  const draft = structuredClone(local.store.get().sessions[0]);
  draft.notes = 'Unfinished local changes';
  draft.photos.top = { id: crypto.randomUUID(), blob: jpeg() };
  await local.store.update(next => { next.draft = draft; });
  await remote.store.update(next => { next.sessions[1].notes = 'Edited elsewhere'; });
  await remote.sync();
  const engine = createJournalSync({ vault: local.vault, store: local.store, drive: { connection: owner },
    persistence: local.persistence, connect: cloud.api, signal: signal() });
  try {
    await engine.run();
    assert.equal(engine.read().result.kind, 'synced');
    assert.match(engine.read().statusText, /draft stays on this device/i);
    assert.equal(local.store.get().sessions[1].notes, 'Edited elsewhere');
    assert.deepEqual(local.store.get().draft, draft);
    for (const edit of [
      next => { next.sessions[0].notes = 'Edited elsewhere'; },
      next => { removeSession(next, draft.id); },
    ]) {
      await remote.store.update(edit);
      await remote.sync();
      await engine.run();
      assert.equal(engine.read().result.kind, 'draft');
      assert.equal(local.store.get().sessions[0].notes, 'Fictional check-in');
      assert.deepEqual(local.store.get().draft, draft);
    }
    assert.deepEqual(await savedCounts(cloud, local.vault), [2, 2, 2, 1]);
  } finally {
    engine.close();
    local.vault.close();
    remote.vault.close();
  }
  const reopened = await device(await unlock(password), db2, cloud);
  assert.deepEqual(reopened.store.get().draft, draft);
  await reopened.store.update(next => { next.draft = null; });
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.equal(reopened.store.get().sessions.length, 1);
  assert.equal(cloud.puts.length, 4);
  reopened.vault.close();
});

test('a previously prepared upload can finish after a draft opens without sharing the draft', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    await local.store.update(next => { next.sessions.push(session('01', 'Fictional check-in')); });
    await assert.rejects(local.sync(undefined, { api: failBeforeSend(cloud) }), { code: 'REQUEST_FAILED' });
    const { record } = (await local.persistence.read()).pending;
    await local.store.update(next => { next.draft = session('02', 'Private draft'); });
    assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, local.vault), [0, 1]);
    assert.equal(cloud.puts.at(-1).id, record.id);
    assert.equal(local.store.get().draft.notes, 'Private draft');
  } finally {
    local.vault.close();
  }
});

test('draft-time uploads require an independently checked committed backup and track its own revision', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), database, cloud, null);
  try {
    await local.sync();
    await local.store.update(next => { next.sessions.push(session('01', 'Fictional check-in')); });
    // A real encrypted backup from before the draft models the vault projection.
    const snapshot = { revision: local.vault.revision, blob: await local.vault.backup() };
    await local.store.update(next => { next.draft = session('02', 'Private draft'); });
    const revision = local.vault.revision;
    const full = await local.vault.backup();
    assert.equal((await local.vault.readBackup(full)).draft.notes, 'Private draft');
    local.vault.committedBackup = undefined;
    assert.equal((await local.sync(undefined, { checkRemote: true })).kind, 'draft');
    local.vault.committedBackup = async () => ({ revision, blob: full });
    await assert.rejects(local.sync(), { code: 'INVALID_SNAPSHOT' });
    assert.equal(cloud.puts.length, 1);
    local.vault.committedBackup = async () => snapshot;
    cloud.interrupt();
    await assert.rejects(local.sync(), { code: 'REQUEST_FAILED' });
    const { pending } = await local.persistence.read();
    assert.equal(pending.record.revision, snapshot.revision);
    assert.equal(pending.localRevision, revision);
    cloud.recover();
    assert.equal((await local.sync()).kind, 'synced');
    assert.equal((await local.persistence.read()).revision, revision);
    assert.equal(local.store.get().draft.notes, 'Private draft');
    await local.store.update(next => { next.draft.notes = 'More draft text'; });
    assert.equal((await local.sync(undefined, { checkRemote: true })).kind, 'synced');
    await local.store.update(next => { next.draft = null; });
    assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, local.vault), [0, 1]);
  } finally {
    local.vault.close();
  }
});

test('paused settings are local to the storage ID without changing the remote journal ID', async () => {
  const cloud = simulatedDrive();
  const database = globalThis.indexedDB = memoryDatabase();
  const vault = await create(password, emptyJournal());
  const store = writer(vault, vault.journal, () => true);
  const scoped = Object.create(vault, { storageId: { value: 'isolated-' + vault.journalId } });
  const engine = createJournalSync({ vault: scoped, store, drive: { connection: owner }, connect: cloud.api });
  try {
    assert.equal(engine.read().paused, false);
    await engine.configure(true);
    await engine.run();
    assert.equal((await cloud.api().listJournals())[0].journalId, vault.journalId);
    await engine.configure(false);
    assert.equal(engine.read().paused, true);
    assert.equal(await checkpoint(vault.journalId, database).read(), null);
    assert.equal((await checkpoint(scoped.storageId, database).read()).enabled, false);
  } finally {
    engine.close();
    vault.close();
  }
});

test('a second device cannot silently pull a late photo when the deleting device closes first', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const a = await device(await create(password, emptyJournal()), db, cloud, null);
  await a.sync();
  const [base] = await cloud.api().listJournals();
  const db2 = globalThis.indexedDB = memoryDatabase();
  const b = await device(await restore(await cloud.api().downloadJournal(base), password), db2, cloud, base.id);
  await a.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
  cloud.interrupt();
  await assert.rejects(a.sync(), { code: 'REQUEST_FAILED' });
  await a.store.update(next => { next.sessions = []; });
  const retry = await a.sync();
  a.vault.close();
  cloud.recover();
  const review = await b.sync();
  assert.deepEqual(b.store.get().sessions, []);
  assert.notEqual(retry.kind, 'synced');
  assert.equal(review.kind, 'synced');
  assert.equal((await b.sync()).kind, 'synced');
  assert.deepEqual(b.store.get().sessions, []);
  b.vault.close();
  globalThis.indexedDB = db;
  const reopened = await device(await unlock(password), db, cloud);
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.deepEqual(reopened.store.get().sessions, []);
  assert.equal(cloud.puts.length, 3);
  reopened.vault.close();
});

test('a second tab deleting during the last settings read blocks stale upload bytes', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const a = await device(await create(password, emptyJournal()), db, cloud, null);
  await a.sync();
  await a.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
  const b = await device(await unlock(password), db, cloud);
  let sending = false;
  const api = cloud.api();
  const persistence = { ...a.persistence, async read() {
    const saved = await a.persistence.read();
    if (sending) {
      sending = false;
      await b.store.update(next => { next.sessions = []; });
    }
    return saved;
  } };
  try {
    await assert.rejects(a.sync(undefined, { persistence, api: { ...api, publishJournal(...args) {
      sending = true;
      return api.publishJournal(...args);
    } } }), { code: 'CONFLICT' });
    assert.deepEqual(await savedCounts(cloud, b.vault), [0]);
    assert.equal((await b.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, b.vault), [0]);
  } finally {
    a.vault.close();
    b.vault.close();
  }
});

test('a cross-tab deletion after dispatch prevents a stale synced status and retains the confirmed parent', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const a = await device(await create(password, emptyJournal()), db, cloud, null);
  await a.sync();
  await a.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
  const b = await device(await unlock(password), db, cloud);
  const api = cloud.api();
  try {
    await assert.rejects(a.sync(undefined, { api: { ...api, async publishJournal(...args) {
      const saved = await api.publishJournal(...args);
      await b.store.update(next => { next.sessions = []; });
      return saved;
    } } }), { code: 'CONFLICT' });
    const pending = (await b.persistence.read()).pending;
    assert.equal((await b.sync()).kind, 'synced');
    assert.equal([...cloud.files.values()].at(-1).appProperties.parent1, pending.record.id);
    assert.deepEqual(await savedCounts(cloud, b.vault), [0, 1, 0]);
  } finally {
    a.vault.close();
    b.vault.close();
  }
});

for (const [code, delays] of [
  ['REQUEST_FAILED', [15_000, 60_000, 180_000]],
  ['CHECKPOINT_CHANGED', Array(8).fill(150)],
  ['LOCAL_EDIT', Array(8).fill(150)],
]) {
  test(code + ' stops automatic retries, retains local changes and resumes on Sync now', async t => {
    const cloud = simulatedDrive();
    const db = globalThis.indexedDB = memoryDatabase();
    const local = await device(await create(password, emptyJournal()), db, cloud, null);
    let calls = 0;
    let fail = true;
    const connect = () => ({ ...cloud.api(), async listJournals(id) {
      calls++;
      if (fail) throw Object.assign(new Error('Fictional interruption'), { code });
      return cloud.api().listJournals(id);
    } });
    const clock = t.mock.timers;
    clock.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const engine = createJournalSync({ vault: local.vault, store: local.store, drive: { connection: owner },
      persistence: local.persistence, connect, signal: signal() });
    try {
      await engine.run();
      assert.equal(calls, 1);
      for (const [index, delay] of delays.entries()) {
        if (code === 'REQUEST_FAILED') {
          await local.store.update(next => { next.sessions.push(session('01', 'Offline')); });
          engine.changed();
        }
        clock.tick(delay - 1);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(calls, index + 1);
        clock.tick(1);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(calls, index + 2);
      }
      assert.equal(engine.read().result.kind, 'error');
      await local.store.update(next => { next.sessions.push(session('02', 'Still offline')); });
      engine.changed();
      clock.tick(240_000);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls, delays.length + 1);
      assert.equal(cloud.puts.length, 0);
      fail = false;
      await engine.run();
      assert.equal(engine.read().result.kind, 'synced');
      assert.deepEqual(await savedCounts(cloud, local.vault), [code === 'REQUEST_FAILED' ? 4 : 1]);
    } finally {
      engine.close();
      local.vault.close();
      clock.reset();
    }
  });
}

test('an early conflict choice preserves the deletion even when the old photo appears after both devices close', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const a = await device(await create(password, emptyJournal()), db, cloud, null);
  await a.sync();
  const [base] = await cloud.api().listJournals();
  const db2 = globalThis.indexedDB = memoryDatabase();
  const b = await device(await restore(await cloud.api().downloadJournal(base), password), db2, cloud, base.id);
  await a.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
  cloud.interrupt();
  await assert.rejects(a.sync(), { code: 'REQUEST_FAILED' });
  const late = (await a.persistence.read()).pending.record;
  await a.store.update(next => { next.sessions = []; next.prefs.quality = 'detail'; });
  assert.equal((await a.sync()).kind, 'again');
  const correction = (await a.persistence.read()).head;
  a.vault.close();

  // A concurrent preference change prompts a real choice before the photo is visible.
  await b.store.update(next => { next.prefs.quality = 'compact'; });
  const review = await b.sync();
  assert.equal(review.kind, 'conflict');
  assert.deepEqual(review.choices.map(entry => entry.count), [0, 0]);
  assert.ok(review.parents.includes(correction));
  await b.sync({ id: correction, revision: review.revision, parents: review.parents });
  assert.equal((await b.sync()).kind, 'synced');
  const resolution = (await b.persistence.read()).head;
  b.vault.close();
  cloud.recover();

  assert.equal(cloud.files.get(correction).appProperties.supersedes, late.id);
  for (const database of [db2, db]) {
    globalThis.indexedDB = database;
    const reopened = await device(await unlock(password), database, cloud);
    assert.equal((await reopened.sync()).kind, 'synced');
    assert.deepEqual(reopened.store.get().sessions, []);
    assert.equal(reopened.store.get().prefs.quality, 'detail');
    assert.equal((await reopened.persistence.read()).head, resolution);
    reopened.vault.close();
  }
  assert.equal(cloud.puts.length, 5);
});

async function interruptEdits(cloud, local, count) {
  const ids = [];
  for (let index = 0; index < count; index++) {
    await local.store.update(next => {
      if (!index) next.sessions.push(session('02', 'Fictional check-in'));
      next.sessions[0].notes = 'Offline update ' + index;
    });
    cloud.interrupt();
    await assert.rejects(local.sync(), { code: 'REQUEST_FAILED' });
    ids.push((await local.persistence.read()).pending.record.id);
  }
  return ids;
}

for (const visible of [[1], [0], [1, 0]]) {
  test('first correction protects a second device and a new restore when interrupted writes appear in order ' +
      visible.join(', '), async () => {
    const cloud = simulatedDrive();
    const db = globalThis.indexedDB = memoryDatabase();
    const sender = await device(await create(password, emptyJournal()), db, cloud, null);
    await sender.sync();
    const [base] = await cloud.api().listJournals();
    const db2 = globalThis.indexedDB = memoryDatabase();
    const receiver = await device(await restore(await cloud.api().downloadJournal(base), password), db2, cloud, base.id);
    const ids = await interruptEdits(cloud, sender, 2);
    await sender.store.update(next => { next.sessions = []; });
    assert.equal((await sender.sync()).kind, 'again');
    const correction = await sender.persistence.read();
    sender.vault.close();

    for (const index of visible) {
      cloud.recover(ids[index]);
      assert.equal((await receiver.sync()).kind, 'synced');
      assert.deepEqual(receiver.store.get().sessions, []);
      assert.equal((await receiver.persistence.read()).head, correction.head);
    }
    const api = cloud.api();
    const { heads } = await journalGraph(api, base.journalId);
    assert.deepEqual(heads.map(head => head.id), [correction.head]);
    assert.deepEqual([heads[0].supersedes, ...heads[0].supersededIds], ids);
    assert.deepEqual(correction.superseded, []);
    assert.equal(correction.pending, null);
    receiver.vault.close();

    const db3 = globalThis.indexedDB = memoryDatabase();
    const restored = await device(await restore(await api.downloadJournal(heads[0]), password), db3, cloud, heads[0].id);
    assert.deepEqual(restored.store.get().sessions, []);
    cloud.recover();
    assert.equal((await restored.sync()).kind, 'synced');
    assert.deepEqual(restored.store.get().sessions, []);
    assert.equal(cloud.puts.length, 4);
    restored.vault.close();
  });
}

for (const dispatched of [false, true]) {
  test('a legacy partial correction is rebuilt before retry when dispatched is ' + dispatched, async () => {
    const cloud = simulatedDrive();
    const db = globalThis.indexedDB = memoryDatabase();
    const sender = await device(await create(password, emptyJournal()), db, cloud, null);
    await sender.sync();
    const ids = await interruptEdits(cloud, sender, 2);
    await sender.store.update(next => { next.sessions = []; });
    await assert.rejects(sender.sync(undefined, { api: failBeforeSend(cloud) }), { code: 'REQUEST_FAILED' });
    const saved = await sender.persistence.read();
    const record = { ...saved.pending.record };
    delete record.supersededIds;
    await sender.persistence.write(saved, { ...saved, pending: { ...saved.pending, record, dispatched } });

    assert.equal((await sender.sync()).kind, 'again');
    assert.equal(cloud.files.has(record.id), false);
    cloud.recover();
    const { heads } = await journalGraph(cloud.api(), sender.vault.journalId);
    assert.equal(heads.length, 1);
    assert.deepEqual([heads[0].supersedes, ...heads[0].supersededIds], dispatched ? [...ids, record.id] : ids);
    assert.equal((await sender.sync()).kind, 'synced');
    assert.deepEqual(sender.store.get().sessions, []);
    sender.vault.close();
  });
}

test('an incomplete acknowledgment retains every uncertain ID until the exact correction is confirmed', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const sender = await device(await create(password, emptyJournal()), db, cloud, null);
  await sender.sync();
  const ids = await interruptEdits(cloud, sender, 2);
  await sender.store.update(next => { next.sessions = []; });
  const api = cloud.api();
  await assert.rejects(sender.sync(undefined, { api: { ...api, async publishJournal(...args) {
    const saved = await api.publishJournal(...args);
    return { ...saved, supersededIds: undefined };
  } } }), { code: 'JOURNAL_REMOTE' });
  const held = await sender.persistence.read();
  assert.deepEqual(held.superseded.map(item => item.id), ids);
  assert.deepEqual(held.pending.record.supersededIds, ids.slice(1));
  cloud.recover();
  assert.equal((await sender.sync()).kind, 'synced');
  assert.deepEqual((await sender.persistence.read()).superseded, []);
  assert.deepEqual(sender.store.get().sessions, []);
  assert.equal(cloud.puts.length, 4);
  sender.vault.close();
});

test('supersession references must be canonical, distinct, bounded and free of cycles', () => {
  const base = { id: 'base', parents: [] };
  const node = { id: 'current', parents: ['base'], supersedes: 'a' };
  const graph = overrides => describeGraph(new Map([['base', base], ['current', { ...node, ...overrides }]]));
  for (const supersededIds of [[], null, 'ab', ['a'], ['b', 'b'], [''], ['bad/id'], [2], ['base'], ['current'],
    Array.from({ length: 12 }, (_, i) => 'id-' + i)]) {
    assert.throws(() => graph({ supersededIds }), { code: 'MISSING_VERSION' });
  }
  assert.throws(() => graph({ supersedes: undefined, supersededIds: ['b'] }), { code: 'MISSING_VERSION' });
  const linked = { ...node, supersededIds: ['b'] };
  assert.throws(() => describeGraph(new Map([['base', base], ['current', linked],
    ['b', { id: 'b', parents: ['current'] }]])), { code: 'MISSING_VERSION' });
});

test('the thirteenth uncertain write pauses without dropping any ID and can recover a confirmed reply', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const sender = await device(await create(password, emptyJournal()), db, cloud, null);
  await sender.sync();
  const ids = await interruptEdits(cloud, sender, 13);
  await sender.store.update(next => { next.sessions = []; });
  const before = await sender.persistence.read();
  assert.deepEqual(before.superseded.map(item => item.id), ids.slice(0, 12));
  assert.deepEqual([before.pending.record.supersedes, ...before.pending.record.supersededIds], ids.slice(0, 12));
  assert.equal(before.pending.record.id, ids[12]);
  await assert.rejects(sender.sync(), { code: 'SUPERSESSION_LIMIT' });
  assert.equal(cloud.puts.length, 14);
  assert.equal((await sender.persistence.read()).stamp, before.stamp);
  sender.vault.close();
  const reopened = await device(await unlock(password), db, cloud);
  await assert.rejects(reopened.sync(), { code: 'SUPERSESSION_LIMIT' });
  assert.deepEqual(reopened.store.get().sessions, []);
  cloud.recover(ids[12]);
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.deepEqual((await reopened.persistence.read()).superseded, []);
  cloud.recover();
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.deepEqual(reopened.store.get().sessions, []);
  assert.equal(cloud.puts.length, 15);
  reopened.vault.close();
});

test('supersession hides only the late version and preserves concurrent descendants', () => {
  const graph = list => describeGraph(new Map(list.map(item => [item.id, item])));
  const base = { id: 'base', parents: [] };
  const late = { id: 'late', parents: ['base'] };
  const correction = { id: 'correction', parents: ['base'], supersedes: 'late' };
  const edit = { id: 'edit', parents: ['late'] };
  assert.deepEqual(graph([base, correction]).heads, [correction]);
  assert.deepEqual(graph([base, late, correction]).heads, [correction]);
  assert.deepEqual(graph([base, late, edit, correction]).heads, [correction, edit]);
  assert.throws(() => graph([base, correction, { ...late, supersedes: 'correction' }]), { code: 'MISSING_VERSION' });
});

test('a folder denial sends no journal and never leaves a phantom reservation blocking the next sync', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, pairOfSessions()), db, cloud, null);
  try {
    cloud.denyFolder(true);
    await assert.rejects(local.sync(), { status: 403 });
    assert.equal(cloud.puts.length, 0);
    assert.equal((await local.persistence.read()).pending.dispatched, false);
    await local.store.update(next => { next.sessions = []; });
    cloud.denyFolder(false);
    for (let n = 0; n < 4; n++) assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, local.vault), [0]);
    assert.equal([...cloud.files.values()][0].appProperties.supersedes, undefined);
  } finally {
    local.vault.close();
  }
});

test('a failed upload session and a preflight check leave the pending body unsent', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud, null);
  try {
    await local.sync();
    await local.store.update(next => { next.sessions.push(session('03', 'Fictional check-in')); });
    const api = { ...cloud.api(), async publishJournal(record, blob, verify) {
      assert.equal(verify.supportsDispatch, true);
      await verify();
      await verify(async () => { throw Object.assign(new Error('Session refused'), { status: 403 }); }, false);
    } };
    await assert.rejects(local.sync(undefined, { api }), { status: 403 });
    assert.equal((await local.persistence.read()).pending.dispatched, false);
    await local.store.update(next => { next.sessions = []; });
    assert.equal((await local.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, local.vault), [0]);
  } finally {
    local.vault.close();
  }
});

test('pause committed by another tab after reading settings prevents even the first media request', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud, null);
  await local.sync();
  await local.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
  const other = createJournalSync({ vault: local.vault, store: local.store, drive: {},
    persistence: local.persistence, connect: cloud.api });
  let finalRead = false;
  const persistence = { ...local.persistence, async read() {
    const saved = await local.persistence.read();
    if (finalRead) {
      finalRead = false;
      await other.configure(false);
    }
    return saved;
  } };
  const real = cloud.api();
  const api = { ...real, publishJournal(...args) {
    finalRead = true;
    return real.publishJournal(...args);
  } };
  try {
    await assert.rejects(local.sync(undefined, { persistence, api }), { code: 'CHECKPOINT_CHANGED' });
    assert.equal((await local.persistence.read()).enabled, false);
    assert.deepEqual(await savedCounts(cloud, local.vault), [0]);
  } finally {
    other.close();
    local.vault.close();
  }
});

test('pause completes during a stalled chunk and blocks the next request', { timeout: 4000 }, async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud, null);
  const began = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  const connect = () => ({ ...cloud.api(), async publishJournal(record, blob, verify) {
    await verify(() => { calls++; began.resolve(); return release.promise; }, true);
    await verify(() => { calls++; }, true);
  } });
  const engine = createJournalSync({ vault: local.vault, store: local.store, drive: { connection: owner },
    persistence: local.persistence, connect });
  try {
    const upload = engine.run();
    await began.promise;
    await engine.configure(false);
    assert.equal(engine.read().paused, true);
    assert.equal((await local.persistence.read()).enabled, false);
    release.resolve();
    await upload;
    assert.equal(calls, 1);
    assert.equal(engine.read().paused, true);
  } finally {
    release.resolve();
    engine.close();
    local.vault.close();
  }
});

test('a second tab serializes pause with request start but does not wait for its reply', { timeout: 4000 }, async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud, null);
  const other = createJournalSync({ vault: local.vault, store: local.store, drive: {},
    persistence: local.persistence, connect: cloud.api });
  const guarded = Promise.withResolvers(), allow = Promise.withResolvers(), reply = Promise.withResolvers();
  const events = [];
  local.vault.withCurrentForDispatch = async (revision, signal, start) => {
    guarded.resolve();
    await allow.promise;
    signal.throwIfAborted();
    assert.equal(revision, local.vault.revision);
    start();
  };
  const api = { ...cloud.api(), async publishJournal(record, blob, verify) {
    await verify(() => { events.push('sent'); return reply.promise; }, true);
    await verify(() => { events.push('another request'); }, true);
  } };
  try {
    const upload = assert.rejects(local.sync(undefined, { api }), { code: 'CHECKPOINT_CHANGED' });
    await guarded.promise;
    const pause = other.configure(false).then(() => events.push('paused'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, []);
    allow.resolve();
    await pause;
    assert.deepEqual(events, ['sent', 'paused']);
    reply.resolve();
    await upload;
    assert.deepEqual(events, ['sent', 'paused']);
    assert.equal((await local.persistence.read()).enabled, false);
  } finally {
    allow.resolve();
    reply.resolve();
    other.close();
    local.vault.close();
  }
});

test('without cross-tab locks the journal remains local and pause still works', async t => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud, null);
  const connect = () => ({ ...cloud.api(), async publishJournal(record, blob, verify) {
    await verify(() => assert.fail('No coordinated dispatch'), true);
  } });
  const engine = createJournalSync({ vault: local.vault, store: local.store, drive: { connection: owner },
    persistence: local.persistence, connect });
  t.mock.getter(Object.getPrototypeOf(navigator), 'locks', () => undefined);
  try {
    await engine.run();
    assert.equal(engine.read().result.kind, 'error');
    assert.match(engine.read().statusText, /across tabs/);
    assert.equal((await local.persistence.read()).pending.dispatched, false);
    await engine.configure(false);
    assert.equal(engine.read().paused, true);
    assert.equal(cloud.puts.length, 0);
  } finally {
    engine.close();
    local.vault.close();
  }
});

test('the optional vault dispatch barrier can reject a stale revision before any request body leaves', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const a = await device(await create(password, emptyJournal()), db, cloud, null);
  await a.sync();
  await a.store.update(next => { next.sessions.push(session('02', 'Fictional check-in')); });
  const b = await device(await unlock(password), db, cloud);
  let checks = 0;
  a.vault.withCurrentForDispatch = async (revision, signal) => {
    assert.equal(revision, a.vault.revision);
    signal.throwIfAborted();
    checks++;
    await b.store.update(next => { next.sessions = []; });
    await a.vault.assertCurrent();
  };
  try {
    await assert.rejects(a.sync(), { code: 'CONFLICT' });
    assert.equal(checks, 1);
    assert.equal((await a.persistence.read()).pending.dispatched, false);
    assert.equal((await b.sync()).kind, 'synced');
    assert.deepEqual(await savedCounts(cloud, b.vault), [0]);
  } finally {
    a.vault.close();
    b.vault.close();
  }
});

test('Drive guards only actual media as journal dispatch and preserves supersession metadata', async () => {
  for (const size of [128, 9 * 1024 * 1024]) {
    const api = simulatedDrive().api();
    const encrypted = new Uint8Array(size);
    const blob = new Blob([encrypted], { type: binary });
    const record = { id: await api.reserveJournalId(), journalId: 'a'.repeat(32),
      size, sha256: hash(encrypted), revision: crypto.randomUUID(), parents: [], supersedes: 'reserved-old', supersededIds: ['reserved-later','reserved-last'] };
    const started = [];
    const verify = (start, media) => { started.push(media); return start(); };
    verify.supportsDispatch = true;
    const saved = await api.publishJournal(record, blob, verify);
    assert.deepEqual(started, size === 128 ? [false, false, true] : [false, false, false, true, true]);
    assert.equal(saved.supersedes, record.supersedes);
    assert.deepEqual(saved.supersededIds, record.supersededIds);
    assert.equal((await api.listJournals(record.journalId))[0].supersedes, record.supersedes);
    await assert.rejects(api.publishJournal({ ...record, supersedes: 'another-id' }, blob, verify));
  }
});

for (const confirmed of [1, 12]) {
  test('overflow resumes with ' + confirmed + ' earlier receipts even if the last reservation never landed', async () => {
    const cloud = simulatedDrive();
    const db = globalThis.indexedDB = memoryDatabase();
    const sender = await device(await create(password, emptyJournal()), db, cloud, null);
    await sender.sync();
    const ids = await interruptEdits(cloud, sender, 13);
    await sender.store.update(next => { next.sessions = []; });
    await assert.rejects(sender.sync(), { code: 'SUPERSESSION_LIMIT' });
    sender.vault.close();
    for (const id of ids.slice(0, confirmed)) cloud.recover(id);
    const reopened = await device(await unlock(password), db, cloud);
    assert.equal((await reopened.sync()).kind, 'again');
    assert.equal((await reopened.sync()).kind, 'synced');
    const { heads } = await journalGraph(cloud.api(), reopened.vault.journalId);
    assert.equal(heads.length, 1);
    assert.deepEqual(heads[0].parents, [ids[confirmed - 1]]);
    assert.deepEqual([heads[0].supersedes, ...(heads[0].supersededIds ?? [])], ids.slice(confirmed));
    cloud.recover();
    assert.equal((await reopened.sync()).kind, 'synced');
    assert.deepEqual(reopened.store.get().sessions, []);
    assert.equal((await journalGraph(cloud.api(), reopened.vault.journalId)).heads.length, 1);
    reopened.vault.close();
  });
}

test('a second interrupted recovery keeps room for deletion after twelve receipts', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const sender = await device(await create(password, emptyJournal()), db, cloud, null);
  await sender.sync();
  const ids = await interruptEdits(cloud, sender, 13);
  for (const id of ids.slice(0, 12)) cloud.recover(id);
  await sender.store.update(next => { next.sessions[0].notes = 'Retry after receipt'; });
  cloud.interrupt();
  await assert.rejects(sender.sync(), { code: 'REQUEST_FAILED' });
  const retry = (await sender.persistence.read()).pending.record;
  assert.deepEqual(retry.parents, [ids[11]]);
  assert.equal(retry.supersedes, ids[12]);
  assert.equal(retry.supersededIds, undefined);
  await sender.store.update(next => { next.sessions = []; });
  sender.vault.close();
  const reopened = await device(await unlock(password), db, cloud);
  assert.equal((await reopened.sync()).kind, 'again');
  assert.equal((await reopened.sync()).kind, 'synced');
  cloud.recover();
  const { heads } = await journalGraph(cloud.api(), reopened.vault.journalId);
  assert.equal(heads.length, 1);
  assert.deepEqual([heads[0].supersedes, ...heads[0].supersededIds], [ids[12], retry.id]);
  assert.equal((await reopened.sync()).kind, 'synced');
  assert.deepEqual(reopened.store.get().sessions, []);
  reopened.vault.close();
});

test('pause survives view cleanup and a failed pause cannot automatically resume uploading',async()=>{
  const cloud=simulatedDrive()
  const db=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),db,cloud,null)
  const navigation=new AbortController()
  let fail=true
  const persistence={...local.persistence,async write(...args){
    if(fail)throw Error('fixture')
    return local.persistence.write(...args)
  }}
  const engine=createJournalSync({ ...local,drive:{connection:owner},persistence,connect:cloud.api })
  try {
    await assert.rejects(engine.configure(false))
    engine.changed()
    await engine.run()
    assert.equal(engine.read().result.kind,'error')
    assert.equal(cloud.puts.length,0)
    fail=false
    const saved=engine.configure(false,navigation.signal)
    navigation.abort()
    await saved
    assert.equal((await local.persistence.read()).enabled,false)
  } finally {engine.close();local.vault.close()}
})

for(const reason of ['invalidate','disconnect','expiry','account switch']){
  test('sync enable is rejected if '+reason+' occurs while the checkpoint is loading',async()=>{
    const cloud=simulatedDrive()
    const db=globalThis.indexedDB=memoryDatabase()
    const vault=await create(password,emptyJournal())
    const store=writer(vault,vault.journal,()=>true)
    const drive={connection:{...owner}}
    const start=Promise.withResolvers(),done=Promise.withResolvers()
    let reads=0,writes=0
    const persistence={async read(){if(++reads===2){start.resolve();await done.promise}return null},
      async write(){writes++}}
    const engine=createJournalSync({vault,store,drive,persistence,connect:cloud.api})
    try {
      const opening=engine.configure(true)
      await start.promise
      if(reason==='expiry')drive.connection.expires=0
      else if(reason==='account switch')drive.connection={...owner,accountId:'other'}
      else engine[reason]()
      done.resolve()
      await assert.rejects(opening)
      assert.equal(writes,0)
      assert.equal(engine.read().enabled,false)
    }finally{engine.close();vault.close()}
  })
}

test('first journal sync waits for an explicit parent selection and reuses it after a local reset', async t => {
  let picks = 0;
  const cloud = simulatedDrive({ pickParent: async () => {
    if (++picks === 1) throw Error('Folder selection canceled.');
    cloud.folders.set('shared-parent', {
      id: 'shared-parent', name: 'OpenDoers', parents: ['fixture-my-drive'],
      mimeType: 'application/vnd.google-apps.folder', ownedByMe: true, shared: false, trashed: false,
    });
    return 'shared-parent';
  } });
  cloud.folders.clear();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud, null);
  const engine = createJournalSync({ ...local, drive: { connection: owner }, connect: cloud.api });
  try {
    await t.waitFor(() => assert.equal(engine.read().result.kind, 'error'));
    assert.match(engine.read().statusText, /Sync now/);
    assert.equal(picks, 0);
    const pending = (await local.persistence.read()).pending;
    assert.equal(pending.dispatched, false);
    await engine.run();
    assert.match(engine.read().statusText, /canceled/);
    assert.equal(picks, 1);
    assert.equal(cloud.puts.length, 0);
    assert.equal(cloud.folders.size, 0);
    await engine.run();
    assert.equal(engine.read().result.kind, 'synced');
    assert.equal(cloud.puts[0].id, pending.record.id);
    assert.deepEqual(await savedCounts(cloud, local.vault), [0]);
  } finally {
    engine.close();
    local.vault.close();
  }
  const nextDB = globalThis.indexedDB = memoryDatabase();
  const next = await device(await create(password, emptyJournal()), nextDB, cloud, null);
  try {
    await cloud.api().prepareParent();
    assert.equal((await next.sync()).kind, 'synced');
    assert.equal(picks, 2);
    assert.equal(cloud.folders.size, 3);
    const app = [...cloud.folders.values()].find(item => item.name === 'HairStills');
    assert.deepEqual(app.parents, ['shared-parent']);
    assert.equal(cloud.puts.length, 2);
  } finally {
    next.vault.close();
  }
});

test('disconnect while choosing a parent leaves the existing local journal unlinked', async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const cloud = simulatedDrive({ pickParent: async () => { started.resolve(); return finish.promise; } });
  cloud.folders.clear();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud);
  const engine = createJournalSync({ ...local, drive: { connection: owner }, connect: cloud.api });
  try {
    const opening = engine.configure(true);
    await started.promise;
    engine.disconnect();
    finish.resolve('late-folder');
    await assert.rejects(opening, { name: 'AbortError' });
    assert.equal(await local.persistence.read(), null);
    assert.equal(cloud.folders.size, 0);
    assert.equal(cloud.puts.length, 0);
  } finally {
    engine.close();
    local.vault.close();
  }
});

test('a new sync checkpoint pins the selected parent before the first upload', async () => {
  const cloud = simulatedDrive();
  const db = globalThis.indexedDB = memoryDatabase();
  const local = await device(await create(password, emptyJournal()), db, cloud);
  const engine = createJournalSync({ ...local, drive: { connection: owner }, connect: cloud.api });
  try {
    await engine.configure(true);
    assert.equal((await local.persistence.read()).publisherId, 'publisher');
    const publisher = cloud.folders.get('publisher');
    cloud.folders.set('replacement', { ...publisher, id: 'replacement', appProperties: {} });
    publisher.name = 'Archived';
    await engine.run();
    assert.match(engine.read().statusText, /OpenDoers folder changed/);
    assert.equal(cloud.puts.length, 0);
    assert.equal(cloud.folders.size, 2);
    cloud.folders.delete('replacement');
    publisher.name = 'OpenDoers';
    await engine.run();
    assert.equal(engine.read().result.kind, 'synced');
    assert.equal(cloud.puts.length, 1);
    assert.equal([...cloud.folders.values()].find(file => file.name === 'HairStills').appProperties.publisherId, 'publisher');
  } finally {
    engine.close();
    local.vault.close();
  }
});

const replacement = 'Fictional new journal password'
function passwordEngine(t, local, cloud, account = owner) {
  const engine = createJournalSync({vault:local.vault,store:local.store,persistence:local.persistence,
    drive:{connection:account},connect:cloud.api})
  t.after(()=>engine.close())
  return engine
}
const resetOptions = (overrides = {}) => ({currentPassword:password,newPassword:replacement,signal:signal(),...overrides})

test('password rotation sends a fresh version despite unchanged content, preserves drafts and adopts offline edits',async t=>{
  const cloud=simulatedDrive()
  const firstDB=globalThis.indexedDB=memoryDatabase()
  const journal=emptyJournal()
  journal.sessions.push(session('01','Fictional check-in'))
  const first=await device(await create(password,journal),firstDB,cloud,null)
  await first.sync()
  const api=cloud.api()
  const [original]=await api.listJournals()
  const originalBytes=await api.downloadJournal(original)
  const secondDB=globalThis.indexedDB=memoryDatabase()
  const second=await device(await restore(originalBytes,password),secondDB,cloud,original.id)
  await second.store.update(j=>{j.sessions.push(session('02','Fictional offline edit'))})
  await first.store.update(j=>{j.draft=session('03','Private draft')})
  const engine=passwordEngine(t,first,cloud)
  await engine.run()
  const result=await engine.changePassword(resetOptions())
  assert.deepEqual(result,{synced:true,pending:false,deviceRemoved:false})
  assert.ok(first.vault.journal.draft)
  assert.equal(cloud.puts.length,2)
  const [rotated]=(await api.listJournals()).filter(item=>item.id!==original.id)
  assert.equal(rotated.journalId,original.journalId)
  assert.deepEqual(rotated.parents,[original.id])
  const rotatedBytes=await api.downloadJournal(rotated)
  globalThis.indexedDB=memoryDatabase()
  await assert.rejects(restore(rotatedBytes,password),{code:'AUTH'})
  const fresh=await restore(rotatedBytes,replacement)
  assert.equal(fresh.journal.draft,null)
  assert.deepEqual(fresh.journal.sessions,journal.sessions)
  fresh.close()
  assert.deepEqual(await api.downloadJournal(original),originalBytes)
  await engine.run()
  assert.equal(cloud.puts.length,2)
  await first.store.update(j=>{j.sessions[0].notes='Fictional remote edit'})
  await engine.run()
  assert.equal(cloud.puts.length,3)
  engine.close()
  const stale=passwordEngine(t,second,cloud)
  await stale.run()
  assert.match(stale.read().result.text,/latest Drive password/)
  assert.equal(cloud.puts.length,3)
  await assert.rejects(stale.changePassword(resetOptions({adoptDrive:true,newPassword:'Wrong fictional secret'})),{code:'AUTH'})
  assert.equal(second.vault.journal.sessions.length,2)
  const adopted=await stale.changePassword(resetOptions({adoptDrive:true}))
  assert.equal(adopted.pending || adopted.synced,true)
  await stale.run()
  assert.equal(stale.read().result.kind,'synced')
  assert.equal(second.store.get().sessions.length,2)
  assert.equal(second.store.get().sessions[0].notes,'Fictional remote edit')
  assert.equal(second.store.get().sessions[1].notes,'Fictional offline edit')
  assert.equal((await first.sync(undefined,{checkRemote:true})).kind,'synced')
  assert.ok(first.store.get().draft)
  assert.deepEqual(first.store.get().sessions,second.store.get().sessions)
  stale.close()
  globalThis.indexedDB=secondDB
  await assert.rejects(unlock(password),{code:'AUTH'})
  const reopened=await unlock(replacement)
  assert.deepEqual(reopened.journal.sessions,second.store.get().sessions)
  reopened.close()
  first.vault.close()
  second.vault.close()
})

test('a 6-character password from an earlier version still syncs, joins, opens from Drive and can be replaced',async t=>{
  const cloud=simulatedDrive()
  const firstDB=globalThis.indexedDB=memoryDatabase()
  const first=await device(await restore(earlierBackup(),earlierPassword),firstDB,cloud,null)
  assert.equal((await first.sync()).kind,'synced')
  const api=cloud.api()
  const [original]=await api.listJournals()
  const secondDB=globalThis.indexedDB=memoryDatabase()
  const second=await device(await restore(await api.downloadJournal(original),earlierPassword),secondDB,cloud,original.id)
  assert.equal(second.vault.journal.sessions[0].notes,earlierNote)
  const engine=passwordEngine(t,first,cloud)
  await engine.run()
  await assert.rejects(engine.changePassword(resetOptions({currentPassword:earlierPassword,newPassword:'sample2'})),{code:'PASSWORD'})
  assert.equal((await engine.changePassword(resetOptions({currentPassword:earlierPassword}))).synced,true)
  engine.close()
  const joining=passwordEngine(t,second,cloud)
  await joining.run()
  assert.equal((await joining.changePassword(resetOptions({currentPassword:earlierPassword,adoptDrive:true}))).synced,true)
  first.vault.close()
  second.vault.close()
})

test('a 6-character Drive password can be adopted but not chosen',async t=>{
  // An earlier version on another device changed the shared password to "sample".
  const cloud=simulatedDrive()
  const firstDB=globalThis.indexedDB=memoryDatabase()
  const first=await device(await create(password,emptyJournal()),firstDB,cloud,null)
  await first.sync()
  const api=cloud.api()
  const [original]=await api.listJournals()
  const bytes=await api.downloadJournal(original)
  await first.store.update(j=>{j.prefs.quality='detail'})
  await first.sync()
  const latest=(await api.listJournals()).find(item=>item.id!==original.id)
  const converted=await withPassword(await api.downloadJournal(latest),password,earlierPassword)
  const sealed=Buffer.from(await converted.arrayBuffer())
  const entry=cloud.files.get(latest.id)
  Object.assign(entry,{bytes:sealed,sha256Checksum:hash(sealed)})
  entry.appProperties.digest=hash(sealed)
  const secondDB=globalThis.indexedDB=memoryDatabase()
  const second=await device(await restore(bytes,password),secondDB,cloud,original.id)
  const engine=passwordEngine(t,second,cloud)
  await engine.run()
  await assert.rejects(engine.changePassword(resetOptions({newPassword:earlierPassword})),{code:'PASSWORD'})
  await assert.rejects(engine.changePassword(resetOptions({newPassword:'wrong1',adoptDrive:true})),{code:'AUTH'})
  await engine.changePassword(resetOptions({newPassword:earlierPassword,adoptDrive:true}))
  engine.close()
  second.vault.close()
  const reopened=await unlock(earlierPassword)
  assert.equal(reopened.journalId,original.journalId)
  reopened.close()
  first.vault.close()
})

test('a lost rotation receipt resumes with the new local password without a duplicate upload',async t=>{
  const cloud=simulatedDrive()
  const database=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),database,cloud,null)
  await local.sync()
  const engine=passwordEngine(t,local,cloud)
  await engine.run()
  cloud.interrupt()
  const result=await engine.changePassword(resetOptions())
  assert.equal(result.pending,true)
  assert.equal(result.synced,false)
  const pending=(await local.persistence.read()).pending
  assert.equal(pending.passwordChange,local.vault.passwordChange.id)
  engine.close()
  local.vault.close()
  cloud.recover()
  const reopened=await device(await unlock(replacement),database,cloud)
  assert.equal((await reopened.sync()).kind,'synced')
  assert.equal((await reopened.sync()).kind,'synced')
  assert.equal(cloud.files.size,2)
  assert.equal((await reopened.persistence.read()).passwordChange,reopened.vault.passwordChange.id)
  reopened.vault.close()
})

test('local-only password change is offline and a paused or disconnected link cannot silently become local',async t=>{
  const cloud=simulatedDrive()
  const database=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),database,cloud)
  const engine=passwordEngine(t,local,cloud,null)
  const outcome=await engine.changePassword(resetOptions())
  assert.deepEqual(outcome,{synced:false,pending:false,deviceRemoved:false})
  assert.equal(cloud.requests.length,0)
  const rev=local.vault.revision
  for(const enabled of [false,true]){
    const previous=await local.persistence.read()
    await local.persistence.write(previous,{...initialCheckpoint(owner.accountId),enabled})
    await assert.rejects(engine.changePassword(resetOptions({currentPassword:replacement,newPassword:password})),{code:'PASSWORD_CHANGE'})
    assert.equal(local.vault.revision,rev)
  }
  assert.equal(cloud.requests.length,0)
  engine.close()
  local.vault.close()
})

test('a sync request during credential verification cannot interrupt a password change',async t=>{
  const cloud=simulatedDrive()
  const database=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),database,cloud,null)
  await local.sync()
  const engine=passwordEngine(t,local,cloud)
  await engine.run()
  const change=local.vault.changePassword.bind(local.vault)
  let concurrent
  t.mock.method(local.vault,'changePassword',options=>{
    // Returning from a platform prompt can also wake background sync.
    concurrent=engine.run()
    return change(options)
  })
  const result=await engine.changePassword(resetOptions())
  await concurrent
  assert.equal(result.synced,true)
  assert.equal(cloud.puts.length,2)
  assert.equal(engine.read().result.kind,'synced')
  engine.close()
  local.vault.close()
})

test('confirmed uploads with lost receipts are acknowledged before adopting a newer Drive password',async t=>{
  const cloud=simulatedDrive()
  const api=cloud.api()
  const localDB=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),localDB,cloud,null)
  await local.sync()
  const saved=session('04','Fictional offline edit')
  await local.store.update(j=>{j.sessions.push(saved)})
  cloud.interrupt()
  await assert.rejects(local.sync())
  const {pending}=await local.persistence.read()
  cloud.recover()
  const file=await api.journalFile(pending.record.id)
  const peerDB=globalThis.indexedDB=memoryDatabase()
  const peer=await device(await restore(await api.downloadJournal(file),password),peerDB,cloud,file.id)
  const other=passwordEngine(t,peer,cloud)
  await other.run()
  assert.equal((await other.changePassword(resetOptions())).synced,true)
  other.close()
  peer.vault.close()

  const engine=passwordEngine(t,local,cloud)
  await engine.run()
  assert.match(engine.read().result.text,/latest Drive password/)
  const previous=await local.persistence.read()
  assert.equal(previous.pending,null)
  assert.equal(previous.head,file.id)
  assert.equal((await engine.changePassword(resetOptions({adoptDrive:true}))).synced,true)
  assert.deepEqual(local.store.get().sessions,[saved])
  assert.equal(cloud.puts.length,3)
  engine.close()
  local.vault.close()
})

test('an exact old backup recovers its Drive parent before adopting a newer password',async t=>{
  const cloud=simulatedDrive()
  const database=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),database,cloud,null)
  await local.sync()
  const file=await local.vault.backup()
  const [initial]=await cloud.api().listJournals()
  const engine=passwordEngine(t,local,cloud)
  await engine.run()
  assert.equal((await engine.changePassword(resetOptions())).synced,true)
  engine.close()
  local.vault.close()

  const otherDB=globalThis.indexedDB=memoryDatabase()
  const restored=await device(await restore(file,password),otherDB,cloud,null)
  const other=passwordEngine(t,restored,cloud)
  await other.run()
  assert.match(other.read().result.text,/latest Drive password/)
  assert.equal((await restored.persistence.read()).head,initial.id)
  assert.equal((await other.changePassword(resetOptions({adoptDrive:true}))).synced,true)
  assert.equal(cloud.puts.length,2)
  other.close()
  restored.vault.close()
})

test('an old-password edit during interrupted rotation is preserved before retrying',async t=>{
  const cloud=simulatedDrive()
  const db=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),db,cloud,null)
  await local.sync()
  const [base]=await cloud.api().listJournals()
  const otherDB=globalThis.indexedDB=memoryDatabase()
  const peer=await device(await restore(await cloud.api().downloadJournal(base),password),otherDB,cloud,base.id)
  await local.vault.changePassword({currentPassword:password,newPassword:replacement,syncParent:base.id})
  const edit=session('17','Fictional peer edit')
  await peer.store.update(j=>{j.sessions.push(edit)})
  await peer.sync()
  const engine=passwordEngine(t,local,cloud)
  await engine.run()
  assert.match(engine.read().result.text,/Drive changed during/)
  assert.equal(cloud.puts.length,2)
  assert.equal((await engine.changePassword(resetOptions({
    currentPassword:replacement,newPassword:password,adoptDrive:true,
  }))).synced,true)
  assert.deepEqual(local.store.get().sessions,[edit])
  assert.equal((await engine.changePassword(resetOptions())).synced,true)
  assert.equal(cloud.puts.length,3)
  engine.close()
  local.vault.close()
  peer.vault.close()
})

test('an unconfirmed upload is replaced under the new password before its delayed receipt appears',async t=>{
  const cloud=simulatedDrive()
  const api=cloud.api()
  const db=globalThis.indexedDB=memoryDatabase()
  const local=await device(await create(password,emptyJournal()),db,cloud,null)
  await local.sync()
  const [base]=await api.listJournals()
  const otherDB=globalThis.indexedDB=memoryDatabase()
  const peer=await device(await restore(await api.downloadJournal(base),password),otherDB,cloud,base.id)
  const edit=session('20','Fictional unsent check-in')
  await local.store.update(j=>{j.sessions.push(edit)})
  cloud.interrupt()
  await assert.rejects(local.sync())
  const {record}=(await local.persistence.read()).pending
  const other=passwordEngine(t,peer,cloud)
  await other.run()
  assert.equal((await other.changePassword(resetOptions())).synced,true)
  other.close()
  const engine=passwordEngine(t,local,cloud)
  await engine.run()
  assert.match(engine.read().result.text,/latest Drive password/)
  assert.deepEqual((await local.persistence.read()).superseded,[record])
  await engine.changePassword(resetOptions({adoptDrive:true}))
  await engine.run()
  cloud.recover()
  await engine.run()
  assert.equal(engine.read().result.kind,'synced')
  assert.equal(cloud.puts.filter(item=>item.id===record.id).length,1)
  const graph=await journalGraph(api,local.vault.journalId)
  assert.equal(graph.heads.length,1)
  globalThis.indexedDB=memoryDatabase()
  const bytes=await api.downloadJournal(graph.heads[0])
  await assert.rejects(restore(bytes,password),{code:'AUTH'})
  const fresh=await restore(bytes,replacement)
  assert.deepEqual(fresh.journal.sessions,[edit])
  fresh.close()
  engine.close()
  peer.vault.close()
  local.vault.close()
})

async function linkedFixture(t) {
  const db = globalThis.indexedDB = memoryDatabase();
  const cloud = simulatedDrive();
  const photos = mockDrive();
  const jpegAPI = createCloud(owner.token,signal(),photos.request);
  const api = {...cloud.api(), list:jpegAPI.list, download:jpegAPI.download, verifyFile:jpegAPI.verifyFile,
    upload: (items,guard,...rest) => jpegAPI.upload(items, Object.assign(guard, {
      dispatch: ((send) => start => send(async () => {await photos.verify(); return start();}))(guard.dispatch)
    }), ...rest)};
  const journal = emptyJournal();
  const a = session('01','Fictional note');
  const b = session('02','Fictional note');
  a.created = Date.parse('2026-11-01T23:59:59-05:00');
  for (const row of [a,b]) row.photos.front.blob = new Blob([row.id.repeat(512)],{type:'image/jpeg'});
  journal.sessions.push(a,b);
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
  const cleanup = async confirmation => cleanBackups({api, vault:first.vault, account:owner,
    state:await first.persistence.read(), signal:signal(), measure, verify:async()=>first.vault.assertCurrent(),
    report(){},confirmation});
  return {db,first,original,enable,api,photos,cloud,sync,cleanup,measure,journal};
}

test('readable sync reuses a prior export, saves only encrypted previews, and restores full photos offline', async t=>{
  const {db,first,enable,api,photos,cloud,sync,measure,journal} = await linkedFixture(t);
  const originalKeys=db.photoRows().map(row=>row.key);
  assert.equal(originalKeys.length,2);
  await enable();
  assert.equal((await sync()).kind,'again');
  assert.equal((await sync()).kind,'synced');
  const jpegs = () => photos.state.writes.filter(item=>item.body.mimeType==='image/jpeg');
  assert.equal(jpegs().length,2);
  assert.equal(cloud.puts.length,3);
  assert.ok(cloud.puts.at(-1).size<4096);
  assert.ok((await first.vault.backup()).size<4096);
  assert.equal(db.photoRows().length,2);
  assert.ok(db.photoRows().every(row=>!originalKeys.includes(row.key) && row.ciphertext.size===jpeg().size+28));
  const previewKeys=db.photoRows().map(row=>row.key);
  assert.ok(first.store.get().sessions.every(s=>s.photos.front.remote.preview));
  await first.store.update(j=>{ j.sessions[0].notes='Notes only'; });
  assert.equal((await sync()).kind,'synced');
  assert.equal((await sync()).kind,'synced');
  assert.equal(jpegs().length,2);
  assert.equal(cloud.puts.length,4);
  assert.deepEqual(db.photoRows().map(row=>row.key),previewKeys);
  assert.ok(cloud.puts.at(-1).size<4096);
  const [head] = (await journalGraph(api,first.vault.journalId)).heads;
  await assert.rejects(downloadVersion(api,head,{password:'wrong password',measure}), {code:'AUTH'});
  const file=await downloadVersion(api,head,{password,measure});
  globalThis.indexedDB=memoryDatabase();
  const second=await restore(file,password);
  second.close();
  const reopened=await unlock(password);
  assert.equal(reopened.journal.sessions[0].notes,'Notes only');
  for(const [i,row] of reopened.journal.sessions.entries()) {
    assert.equal(row.id,journal.sessions[i].id);
    assert.equal(row.photos.front.id,journal.sessions[i].photos.front.id);
    assert.equal(await row.photos.front.blob.text(),await journal.sessions[i].photos.front.blob.text());
  }
  reopened.close();
  await assert.rejects(restore(file,password),{code:'EXISTS'});
});

test('recovery review is read-only, confirmation is single-use and all cleaned versions still restore',async t=>{
  const {first,enable,cloud,api,cleanup,sync,measure,journal} = await linkedFixture(t);
  await enable(); await sync(); await sync();
  const review=await cleanup();
  assert.equal(review.count,2);
  assert.ok(review.bytes>60000);
  assert.equal(cloud.files.size,3);
  assert.equal(cloud.requests.filter(r=>r.method==='PATCH').length,0);
  await assert.rejects(cleanup({...review}),{code:'CLEANUP'});
  assert.deepEqual(await cleanup(review),{moved:2});
  await assert.rejects(cleanup(review),{code:'CLEANUP'});
  const graph=await journalGraph(api,first.vault.journalId);
  assert.equal(graph.heads.length,1);
  assert.equal(graph.files.size,3);
  assert.equal([...cloud.files.values()].filter(file=>file.trashed).length,2);
  for(const row of graph.files.values()) {
    assert.ok(row.linked);
    const blob=await downloadVersion(api,row,{password,measure});
    const recovered=await first.vault.readBackup(blob);
    assert.equal(recovered.sessions[0].notes,row.parents.length?'Second version':'Fictional note');
    assert.equal(await recovered.sessions[0].photos.front.blob.text(),await journal.sessions[0].photos.front.blob.text());
  }
  assert.equal((await sync()).kind,'synced');
  assert.equal((await cleanup()).count,0);
});

test('missing JPEG, corrupt readback and concurrent changes stop cleanup before Trash',async t=>{
  const {first,enable,api,cloud,photos,cleanup,sync} = await linkedFixture(t);
  await enable(); await sync(); await sync();
  const review=await cleanup();
  const file = [...photos.files.values()].find(item=>item.mimeType==='image/jpeg');
  file.mediaBytes='x'.repeat(file.bytes.length);
  await assert.rejects(cleanup(review));
  delete file.mediaBytes;
  const next=await cleanup();
  file.trashed=true;
  await assert.rejects(cleanup(next));
  file.trashed=false;
  const stale=await cleanup();
  await first.store.update(value=>{value.sessions[0].notes='Offline edit';});
  await assert.rejects(cleanup(stale));
  await sync();
  const plan=await cleanup();
  const original=api.downloadJournal;
  api.downloadJournal=async record=>record.originalId?new Blob(['invalid']):original(record);
  await assert.rejects(cleanup(plan));
  assert.equal(cloud.requests.filter(r=>r.method==='PATCH').length,0);
  api.downloadJournal=original;
  assert.equal((await cleanup(await cleanup())).moved,2);
});

test('interrupted photo upload leaves full local bytes and never publishes a partial index',async t=>{
  const {first,enable,cloud,api,sync} = await linkedFixture(t);
  await enable();
  api.upload=async()=>{throw Error('offline')};
  await assert.rejects(sync(),/offline/);
  assert.equal(cloud.files.size,2);
  assert.ok(first.store.get().sessions.every(row=>row.photos.front.blob.size>1024));
});

test('stale Drive dimensions and unreadable media cannot replace a local full photo', async t=>{
  const {first,enable,api,photos,cloud,sync} = await linkedFixture(t);
  const jpeg = [...photos.files.values()].find(item=>item.mimeType==='image/jpeg');
  jpeg.appProperties.edge='3200';
  await enable();
  await assert.rejects(sync(),{code:'PHOTO_CHANGED'});
  assert.equal(cloud.files.size,2);
  jpeg.appProperties.edge='2560';
  assert.equal((await sync()).kind,'again');
  jpeg.mediaBytes='x'.repeat(jpeg.bytes.length);
  await assert.rejects(sync());
  assert.ok(first.store.get().sessions.every(row=>row.photos.front.blob.size>1024));
  delete jpeg.mediaBytes;
  assert.equal((await sync()).kind,'synced');
  assert.equal((await api.list()).length,2);
});

test('retakes restore at full size with report IDs intact, drafts and later deletions remain outside the index',async t=>{
  const {first,enable,api,sync,measure,photos,cleanup} = await linkedFixture(t);
  await enable(); await sync(); await sync();
  const previous=first.store.get().sessions[0].photos.front;
  const draft=session('09','Draft only');
  await first.store.update(j=>{
    const s=j.sessions[0];
    s.history=[{photo:s.photos.front,view:'front',date:s.date,condition:s.condition}];
    s.photos.front={id:crypto.randomUUID(),blob:new Blob(['retake'.repeat(400)],{type:'image/jpeg'})};
    j.reports=[{id:crypto.randomUUID(),created:0,sessionIds:[s.id],photoIds:[previous.id],text:'Fictional report'}];
    j.draft=draft;
  });
  await sync();
  assert.equal((await api.list()).length,3);
  const head=await api.journalFile((await first.persistence.read()).head);
  const restored=await first.vault.readBackup(await downloadVersion(api,head,{measure,password}));
  assert.equal(restored.draft,null);
  assert.equal(restored.reports[0].created,0);
  assert.equal(restored.reports[0].photoIds[0],previous.remote.sourceId);
  assert.equal(restored.sessions[0].history[0].photo.id,previous.remote.sourceId);
  assert.ok(restored.sessions[0].history[0].photo.blob.size>1024);
  await first.store.update(j=>{j.draft=null;removeSession(j,j.sessions[0].id);});
  await sync();
  assert.equal((await api.list()).length,3);
  const missing=photos.files.get(previous.remote.fileId);
  missing.trashed=true;
  const plan=await cleanup();
  assert.equal(plan.count,0);
  assert.equal(plan.kept,2);
  assert.equal(missing.trashed,true);
});

test('a partially interrupted cleanup preserves the history and the next confirmation only touches remaining originals',async t=>{
  const {first,enable,api,sync,cleanup} = await linkedFixture(t);
  await enable(); await sync(); await sync();
  const plan=await cleanup();
  let calls=0;
  const original=api.trashOriginal;
  api.trashOriginal=(...args)=>{
    if(++calls===2)throw Error('interrupted');
    return original(...args);
  };
  await assert.rejects(cleanup(plan),/interrupted/);
  assert.equal((await journalGraph(api,first.vault.journalId)).heads.length,1);
  assert.equal((await sync()).kind,'synced');
  const remaining=await cleanup();
  assert.equal(remaining.count,1);
  assert.deepEqual(await cleanup(remaining),{moved:1});
});

test('moving from a full pending write after a lost receipt never resends the whole journal',async t=>{
  const {first,cloud,sync} = await linkedFixture(t);
  cloud.interrupt();
  await first.store.update(j=>{j.sessions[0].notes='Last offline edit';});
  await assert.rejects(first.sync(),{code:'REQUEST_FAILED'});
  const previous=await first.persistence.read();
  await first.persistence.write(previous,{...previous,readable:true,publisherId:'publisher'});
  cloud.recover();
  await sync();await sync();
  assert.equal(cloud.puts.length,4);
  assert.ok(cloud.puts.at(-1).size<4096);
  assert.equal(first.store.get().sessions[0].notes,'Last offline edit');
});
