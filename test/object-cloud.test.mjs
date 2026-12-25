import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createCloud, sha256 } from '../src/cloud.mjs';
import { createObjectCloud } from '../src/object-cloud.mjs';
import { journalGraph, reconcileJournal } from '../src/journal-sync-engine.mjs';
import { initialCheckpoint } from '../src/journal-sync-state.mjs';
import { archiveRetakes, emptyJournal, writer } from '../src/shared.mjs';
import { create, restore, unlock } from '../src/vault.mjs';
import { initialBackup } from './fixtures/hair-stills-backups.mjs';

const password = 'Fictional rehearsal only';
const token = 'synthetic-grant';
const binary = 'application/octet-stream';
const noop = () => {};
const signal = () => new AbortController().signal;
const kind = file => file.appProperties['hair-stills'];
const data = 'journal-object-v1';
const version = 'journal-manifest-v1';
const checksum = bytes => createHash('sha256').update(bytes).digest('hex');
const buffer = async blob => Buffer.from(await blob.arrayBuffer());

// Isolated vault stores, including reopen and restore's existing-data guard.
function storage() {
  const stores = new Map();
  return { open() {
    const request = {};
    queueMicrotask(() => {
      request.result = {
        close: noop,
        createObjectStore: name => stores.set(name, new Map()),
        transaction() {
          const operations = [], next = structuredClone(stores);
          let aborted = false;
          const tx = {
            abort() { aborted = true; },
            objectStore(name) {
              const store = next.get(name);
              function enqueue(operation) {
                const result = {};
                operations.push(() => {
                  result.result = structuredClone(operation());
                  result.onsuccess?.();
                });
                return result;
              }
              return {
                get: key => enqueue(() => store.get(key)), count: () => enqueue(() => store.size),
                getAll: () => enqueue(() => [...store.values()]),
                put: (value, key) => enqueue(() => { store.set(key, value); }),
                add: value => enqueue(() => { assert.ok(!store.has(value.key)); store.set(value.key, value); }),
                delete: key => enqueue(() => store.delete(key)),
              };
            },
          };
          queueMicrotask(() => {
            for (const operation of operations) if (!aborted) operation();
            if (aborted) return tx.onabort();
            for (const [key, store] of next) stores.set(key, store);
            tx.oncomplete();
          });
          return tx;
        },
      };
      if (!stores.size) request.onupgradeneeded();
      request.onsuccess();
    });
    return request;
  } };
}

function simulatedDrive() {
  const files = new Map(), uploads = [], reads = [];
  const metadata = ({ bytes, ...rest }) => rest;
  let sequence = 0;
  const drive = {
    files, uploads, reads, of: type => [...files.values()].filter(file => kind(file) === type),
    api: (vault, pending = signal()) => createObjectCloud(token, pending, { vault, request }),
    legacy: () => createCloud(token, signal(), request),
  };
  async function request(target, options) {
    const { origin, pathname, searchParams: params } = new URL(target);
    const id = pathname.split('/').at(-1);
    const method = options.method ?? 'GET';
    assert.equal(origin, 'https://www.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    options.signal.throwIfAborted();
    if (id === 'generateIds') return Response.json({ ids: ['reserved-' + ++sequence] });
    if (params.has('q')) {
      const query = params.get('q');
      const parent = query.match(/'([^']+)' in parents/)?.[1];
      const name = query.match(/name = '([^']+)'/)?.[1];
      const mimeType = query.match(/mimeType = '([^']+)'/)?.[1];
      const props = [...query.matchAll(/key='([^']+)' and value='([^']+)'/g)];
      const matches = [...files.values()].filter(file => !file.trashed &&
        (!name || file.name === name) && (!mimeType || file.mimeType === mimeType) &&
        (!parent || file.parents.includes(parent === 'root' ? 'my-drive' : parent)) &&
        props.every(([, key, value]) => file.appProperties[key] === value));
      const offset = Number(params.get('pageToken') ?? 0);
      const page = { files: matches.slice(offset, offset + 2).map(metadata) };
      if (matches.length > offset + 2) page.nextPageToken = String(offset + 2);
      drive.list?.(query, page);
      return Response.json(page);
    }
    if (method === 'GET') {
      const denied = drive.metadata?.(id);
      if (denied) return denied;
      const file = files.get(id);
      if (!file) return new Response(null, { status: 404 });
      if (params.get('alt') === 'media') {
        reads.push(id);
        return drive.media?.(file) ?? new Response(file.bytes, { headers: { 'Content-Type': binary } });
      }
      return Response.json(metadata(file));
    }
    assert.equal(method, 'POST');
    drive.startWrite?.();
    const owned = { ownedByMe: true, shared: false, trashed: false };
    if (pathname === '/drive/v3/files') {
      const folder = JSON.parse(options.body);
      const parentName = { HairStills: 'OpenDoers', Journals: 'HairStills' }[folder.name];
      if (parentName) assert.equal(files.get(folder.parents[0]).name, parentName);
      else assert.deepEqual(folder.parents, ['root']);
      const parents = parentName ? folder.parents : ['my-drive'];
      const file = { ...folder, id: 'folder-' + ++sequence, parents, ...owned };
      files.set(file.id, file);
      return Response.json(file);
    }
    assert.equal(pathname, '/upload/drive/v3/files');
    assert.equal(params.get('uploadType'), 'multipart');
    const boundary = options.headers['Content-Type'].split('boundary=')[1];
    const body = await buffer(options.body);
    const start = body.indexOf('\r\n\r\n') + 4;
    const cut = body.indexOf('\r\n--' + boundary, start);
    const meta = JSON.parse(body.subarray(start, cut));
    const bytes = body.subarray(body.indexOf('\r\n\r\n', cut) + 4, body.lastIndexOf('\r\n--' + boundary));
    const file = { ...meta, ...owned, bytes, size: String(bytes.length), sha256Checksum: checksum(bytes),
      createdTime: new Date(++sequence * 1000).toISOString() };
    assert.equal(file.mimeType, binary);
    assert.equal(files.get(file.parents[0]).shared, false);
    uploads.push(file);
    const blocked = drive.before?.(file);
    if (blocked) return blocked;
    if (files.has(file.id)) return new Response(null, { status: 409 });
    files.set(file.id, file);
    drive.after?.(file);
    return Response.json(metadata(file));
  }
  return drive;
}

function photo(size = 32768) {
  const bytes = Buffer.alloc(size, 42);
  bytes.write('synthetic-private-photo');
  return { id: crypto.randomUUID(), blob: new Blob([bytes], { type: 'image/jpeg' }) };
}

function sample() {
  const journal = emptyJournal();
  for (let n = 0; n < 3; n++) journal.sessions.push({
    id: crypto.randomUUID(), date: '2024-02-29', created: Date.parse('2024-02-29T23:59:59.999-07:00') - n,
    condition: 'dry', notes: 'Fictional spring', photos: { front: photo(32768 + n) },
  });
  journal.sessions[0].observations = [{ metric: '32', view: '', value: 0 }];
  return journal;
}

async function pending(vault, api, parents = []) {
  const blob = await vault.backup();
  const record = { id: await api.reserveJournalId(), journalId: vault.journalId, revision: vault.revision,
    parents, size: blob.size, sha256: await sha256(blob) };
  return { record, blob };
}

function device(vault, drive) {
  const store = writer(vault, vault.journal, () => true);
  let state = initialCheckpoint('synthetic-account');
  const persistence = {
    read: async () => structuredClone(state),
    async write(previous, next) {
      assert.equal(previous.stamp, state.stamp);
      state = structuredClone({ ...next, stamp: crypto.randomUUID() });
      return state;
    },
  };
  return {
    store, persistence,
    sync: () => reconcileJournal({ vault, store, api: drive.api(vault), persistence, state: structuredClone(state),
      signal: signal(), progress: noop, onRemoteChange: noop }),
  };
}

test('real vault and journal engine preserve exact backups across notes, a retake, deletion, restore and restart', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample());
  const source = device(vault, drive);
  assert.equal((await source.sync()).kind, 'synced');
  const first = await vault.backup();
  const originals = drive.of(data).filter(file => file.bytes.length > 32768);
  assert.equal(originals.length, 3);
  for (const file of originals) assert.ok(drive.reads.includes(file.id));
  const count = drive.uploads.length;
  drive.reads.length = 0;
  await source.store.update(journal => { journal.sessions[0].notes = 'Fictional spring edit'; });
  assert.equal((await source.sync()).kind, 'synced');
  assert.deepEqual(drive.uploads.slice(count).map(kind), [data, version]);
  assert.ok(drive.uploads.slice(count).every(file => file.bytes.length < 4096));
  for (const file of originals) assert.ok(!drive.reads.includes(file.id));
  const previous = source.store.get().sessions[0];
  await source.store.update(journal => {
    journal.sessions[0].photos.front = photo(65536);
    archiveRetakes(previous, journal.sessions[0]);
    journal.sessions.pop();
  });
  assert.equal((await source.sync()).kind, 'synced');
  assert.equal(drive.of(data).filter(file => file.bytes.length > 32768).length, 4);
  const expected = structuredClone(source.store.get()), final = await vault.backup();
  const reader = drive.api();
  const records = await reader.listJournals();
  assert.equal(records.length, 3);
  const graph = await journalGraph(reader, vault.journalId);
  assert.equal(graph.heads.length, 1);
  assert.deepEqual(await buffer(await reader.downloadJournal(records[0])), await buffer(first));
  const blob = await reader.downloadJournal(graph.heads[0]);
  assert.deepEqual(await buffer(blob), await buffer(final));
  for (const file of drive.uploads) {
    const transmitted = Buffer.concat([Buffer.from(JSON.stringify({ ...file, bytes: undefined })), file.bytes]);
    for (const value of [token, password, 'synthetic-private-photo', 'Fictional spring', '2024-02-29',
      previous.photos.front.id, ...expected.sessions.flatMap(s => [s.id, s.photos.front.id])]) {
      assert.ok(!transmitted.includes(value));
    }
  }
  vault.close();
  globalThis.indexedDB = storage();
  (await restore(blob, password)).close();
  await assert.rejects(restore(blob, password), { code: 'EXISTS' });
  const reopened = await unlock(password);
  assert.equal(reopened.journal.sessions.length, 2);
  assert.deepEqual(reopened.journal, expected);
  assert.deepEqual(await buffer(await reopened.backup()), await buffer(final));
  reopened.close();
});

test('failed object verification leaves the old head and checkpoint intact, then resumes without resending staged bytes', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, emptyJournal());
  const source = device(vault, drive);
  await source.sync();
  const first = await source.persistence.read();
  await source.store.update(journal => journal.sessions.push(sample().sessions[0]));
  drive.media = file => {
    if (kind(file) === data && file.bytes.length > 32768) {
      return new Response(Buffer.alloc(file.bytes.length), { headers: { 'Content-Type': binary } });
    }
  };
  await assert.rejects(source.sync(), { code: 'JOURNAL_REMOTE' });
  const pending = await source.persistence.read();
  assert.equal(pending.head, first.head);
  assert.ok(pending.pending);
  assert.equal(drive.uploads.filter(file => kind(file) === version).length, 1);
  assert.equal((await journalGraph(drive.api(), vault.journalId)).heads[0].id, first.head);
  const count = drive.uploads.length;
  await assert.rejects(source.sync(), { code: 'JOURNAL_REMOTE' });
  assert.equal(drive.uploads.length, count);
  drive.media = null;
  drive.after = file => { if (kind(file) === version) throw new Error('Lost acknowledgement'); };
  assert.equal((await source.sync()).kind, 'synced');
  const recovered = await source.persistence.read();
  assert.equal(recovered.head, pending.pending.record.id);
  assert.equal(recovered.pending, null);
  assert.deepEqual(drive.uploads.slice(count).map(kind), [version]);
  assert.deepEqual(await buffer(await drive.api().downloadJournal(pending.pending.record)), await buffer(pending.pending.blob));
  vault.close();
});

test('old full snapshots and new versions share a graph while legacy readers keep their original files', async () => {
  globalThis.indexedDB = storage();
  const vault = await restore(initialBackup, password);
  const drive = simulatedDrive(), old = drive.legacy(), api = drive.api(vault);
  const base = await pending(vault, old);
  const saved = await old.publishJournal(base.record, base.blob, noop);
  assert.deepEqual(await api.publishJournal(base.record, base.blob, noop), saved);
  assert.deepEqual(await buffer(await api.downloadJournal(saved)), await buffer(initialBackup));
  const next = structuredClone(vault.journal);
  next.sessions[0].notes = 'Synthetic new client';
  await vault.save(next);
  const update = await pending(vault, api, [saved.id]);
  const tip = await api.publishJournal(update.record, update.blob, noop);
  assert.equal(tip.objectVersion, 1);
  assert.equal(saved.objectVersion, undefined);
  assert.deepEqual((await journalGraph(api, vault.journalId)).heads, [tip]);
  assert.deepEqual(await old.listJournals(), [saved]);
  assert.deepEqual(await buffer(await old.downloadJournal(saved)), await buffer(initialBackup));
  const other = await pending(vault, old, [saved.id]);
  await old.publishJournal(other.record, other.blob, noop);
  const graph = await journalGraph(api, vault.journalId);
  assert.deepEqual(new Set(graph.heads.map(h => h.id)), new Set([tip.id, other.record.id]));
  assert.deepEqual(await buffer(await api.downloadJournal(tip)), await buffer(update.blob));
  vault.close();
});

test('never sends an unauthenticated, draft, wrong-journal or mislabeled backup', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample()), api = drive.api(vault);
  const { record, blob } = await pending(vault, api);
  await assert.rejects(drive.api().publishJournal(record, blob, noop), { code: 'AUTH_REQUIRED' });
  const bytes = await buffer(blob);
  bytes[bytes.length - 1] ^= 1;
  const broken = new Blob([bytes], { type: binary });
  await assert.rejects(api.publishJournal({ ...record, sha256: checksum(bytes) }, broken, noop), { code: 'CORRUPT' });
  await assert.rejects(api.publishJournal({ ...record, journalId: 'a'.repeat(32) }, blob, noop), { code: 'JOURNAL_REMOTE' });
  await assert.rejects(api.publishJournal({ ...record, revision: crypto.randomUUID() }, blob, noop), { code: 'JOURNAL_REMOTE' });
  const next = structuredClone(vault.journal);
  next.draft = structuredClone(next.sessions[0]);
  await vault.save(next);
  const draft = await pending(vault, api);
  await assert.rejects(api.publishJournal(draft.record, draft.blob, noop), { code: 'DRAFT' });
  assert.equal(drive.files.size, 0);
  vault.close();
});

test('bounded requests, expiry, consent cancellation and lost object and version responses', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, emptyJournal());
  const api = drive.api(vault), { record, blob } = await pending(vault, api);
  for (const status of [401, 503]) {
    drive.before = () => new Response(null, { status });
    const attempts = drive.uploads.length;
    await assert.rejects(api.publishJournal(record, blob, noop),
      status === 401 ? { reconnect: true } : { code: 'REQUEST_FAILED', status });
    assert.equal(drive.uploads.length, attempts + 1);
  }
  drive.before = null;
  drive.after = file => { if (kind(file) === data) throw new Error('Lost object acknowledgement'); };
  const pause = new AbortController();
  await assert.rejects(drive.api(vault, pause.signal).publishJournal(record, blob, () => {
    if (drive.of(data).length) pause.abort();
  }), { name: 'AbortError' });
  assert.equal(drive.of(data).length, 1);
  assert.equal(drive.of(version).length, 0);
  drive.media = file => {
    if (kind(file) === version) return new Response(null, { status: 503 });
  };
  await assert.rejects(api.publishJournal(record, blob, noop), { code: 'REQUEST_FAILED', status: 503 });
  assert.equal(drive.of(version).length, 1);
  drive.media = null;
  const attempts = drive.uploads.length;
  const result = await drive.api(vault).publishJournal(record, blob, noop);
  assert.equal(result.id, record.id);
  assert.equal(drive.uploads.length, attempts);
  vault.close();
});

test('refuses missing, changed, shared, foreign and moved files including previously confirmed heads', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample());
  const api = drive.api(vault), { record, blob } = await pending(vault, api);
  const saved = await api.publishJournal(record, blob, noop);
  const folder = drive.of('journal-object-folder-v1')[0];
  const photo = drive.of(data)[1];
  const manifest = drive.of(version)[0];
  for (const file of [folder, photo, manifest]) {
    for (const patch of [{ shared: true }, { ownedByMe: false }, { parents: ['elsewhere'] }, { trashed: true }]) {
      const original = { ...file };
      Object.assign(file, patch);
      await assert.rejects(api.downloadJournal(saved));
      if (file !== manifest || !patch.trashed) await assert.rejects(api.listJournals());
      Object.assign(file, original);
    }
  }
  const corrupt = file => new Response(Buffer.concat([file.bytes, Buffer.from([1])]), { headers: { 'Content-Type': binary } });
  drive.media = file => { if (file === photo) return corrupt(file); };
  // A fresh restore must actually fetch the photo, even if the writer still has a valid copy.
  await assert.rejects(drive.api().downloadJournal(saved), { code: 'JOURNAL_REMOTE' });
  drive.media = null;
  const replace = (file, bytes) => {
    file.bytes = bytes;
    file.size = String(bytes.length);
    file.appProperties.digest = file.sha256Checksum = checksum(bytes);
  };
  const parsed = JSON.parse(manifest.bytes);
  replace(manifest, Buffer.from(JSON.stringify({ ...parsed, version: 2 })));
  await assert.rejects(api.listJournals(), { code: 'JOURNAL_REMOTE' });
  replace(manifest, Buffer.from(JSON.stringify({ ...parsed, parts: parsed.parts.toReversed() })));
  await assert.rejects(api.downloadJournal(saved), { code: 'JOURNAL_REMOTE' });
  replace(manifest, Buffer.from(JSON.stringify(parsed)));
  replace(photo, Buffer.alloc(photo.bytes.length));
  await assert.rejects(api.listJournals(), { code: 'JOURNAL_REMOTE' });
  await assert.rejects(api.downloadJournal(saved), { code: 'JOURNAL_REMOTE' });
  vault.close();
});

test('rejects partial inventories, repeated cursors and sharing changes before manifest publication', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample());
  const api = drive.api(vault), { record, blob } = await pending(vault, api);
  drive.after = file => {
    if (drive.of(data).length === 4) drive.files.get(file.parents[0]).shared = true;
  };
  await assert.rejects(api.publishJournal(record, blob, noop), { code: 'JOURNAL_FOLDER' });
  assert.equal(drive.uploads.length, 4);
  assert.equal(drive.of(version).length, 0);
  drive.of('journal-object-folder-v1')[0].shared = false;
  for (const patch of [{ incompleteSearch: true }, { nextPageToken: '2' }]) {
    drive.list = (query, page) => { if (query.includes(data)) Object.assign(page, patch); };
    await assert.rejects(api.publishJournal(record, blob, noop), { code: 'JOURNAL_REMOTE' });
  }
  assert.equal(drive.uploads.length, 4);
  vault.close();
});

test('a second unlocked device downloads only changed ciphertext while checking remote photo durability', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample());
  const source = device(vault, drive);
  await source.sync();
  const old = await vault.backup();
  const existing = drive.of(data).filter(file => file.bytes.length > 32768);
  await source.store.update(journal => { journal.sessions[0].notes = 'Second device edit'; });
  await source.sync();
  const expected = await vault.backup();
  const head = (await journalGraph(drive.api(), vault.journalId)).heads[0];
  vault.close();
  globalThis.indexedDB = storage();
  const second = await restore(old, password);
  drive.reads.length = 0;
  const incoming = await drive.api(second).downloadJournal(head);
  assert.deepEqual(await buffer(incoming), await buffer(expected));
  assert.equal((await second.readBackup(incoming)).sessions[0].notes, 'Second device edit');
  for (const photo of existing) assert.ok(!drive.reads.includes(photo.id));
  assert.equal(drive.reads.length, 2);
  existing[0].trashed = true;
  await assert.rejects(drive.api(second).downloadJournal(head), { code: 'JOURNAL_REMOTE' });
  second.close();
});

test('a maximum-size encrypted photo remains one immutable object across a crash after staging', async () => {
  globalThis.indexedDB = storage();
  const journal = sample();
  journal.sessions[0].photos.front = photo(4 * 1024 * 1024);
  const drive = simulatedDrive(), vault = await create(password, journal);
  const api = drive.api(vault), { record, blob } = await pending(vault, api);
  drive.before = file => {
    if (kind(file) === version) return new Response(null, { status: 503 });
  };
  await assert.rejects(api.publishJournal(record, blob, noop), { code: 'REQUEST_FAILED' });
  assert.equal(drive.of(data).filter(f => f.bytes.length === 4 * 1024 * 1024 + 28).length, 1);
  assert.deepEqual(await drive.api().listJournals(), []);
  vault.close();
  const reopened = await unlock(password);
  drive.before = null;
  const attempts = drive.uploads.length;
  const saved = await drive.api(reopened).publishJournal(record, blob, noop);
  assert.deepEqual(drive.uploads.slice(attempts).map(kind), [version]);
  assert.deepEqual(await buffer(await drive.api().downloadJournal(saved)), await buffer(blob));
  reopened.close();
});

test('a staged object removed after its read-back blocks publication and a retry repairs only the missing part', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample());
  const api = drive.api(vault), { record, blob } = await pending(vault, api);
  const expected = structuredClone(record);
  await assert.rejects(api.publishJournal(record, blob, noop, () => {
    if (drive.of(data).length === 4) drive.of(data)[1].trashed = true;
  }), { code: 'JOURNAL_REMOTE' });
  assert.deepEqual(drive.uploads.map(kind), [data, data, data, data]);
  const saved = await api.publishJournal(record, blob, noop, () => {
    record.journalId = 'synthetic-private-edit';
    record.parents.push('synthetic-private-parent');
  });
  assert.equal(saved.journalId, expected.journalId);
  assert.deepEqual(saved.parents, expected.parents);
  assert.deepEqual(drive.uploads.slice(4).map(kind), [data, version]);
  assert.deepEqual(await buffer(await drive.api().downloadJournal(saved)), await buffer(blob));
  vault.close();
});

async function publishSample(drive, legacy = false) {
  globalThis.indexedDB = storage();
  const vault = await create(password, sample());
  const api = legacy ? drive.legacy() : drive.api(vault);
  const { record, blob } = await pending(vault, api);
  const saved = await api.publishJournal(record, blob, noop);
  return { vault, api, saved, blob };
}

test('strict sync and download ignore unrelated shared and damaged objects, never missing dependencies', async () => {
  const drive = simulatedDrive();
  const a = await publishSample(drive);
  const photo = drive.of(data)[1];
  const b = await publishSample(drive);
  const reader = drive.api();
  for (const patch of [{ shared: true }, { sha256Checksum: 'a'.repeat(64) }, { trashed: true }]) {
    const original = { ...photo };
    Object.assign(photo, patch);
    assert.deepEqual(await reader.listJournals(b.saved.journalId), [b.saved]);
    assert.deepEqual(await reader.journalFile(b.saved.id), b.saved);
    assert.deepEqual(await buffer(await reader.downloadJournal(b.saved)), await buffer(b.blob));
    await assert.rejects(reader.listJournals(a.saved.journalId), { code: 'JOURNAL_REMOTE' });
    await assert.rejects(reader.downloadJournal(a.saved), { code: 'JOURNAL_REMOTE' });
    Object.assign(photo, original);
  }
  photo.shared = true;
  await b.vault.save({ ...b.vault.journal, reports: [] });
  const update = await pending(b.vault, b.api, [b.saved.id]);
  await b.api.publishJournal(update.record, update.blob, noop);
  a.vault.close();
  b.vault.close();
});

test('onboarding discovers both formats and isolates damaged journals while preserving recoverable siblings', async () => {
  const drive = simulatedDrive();
  const old = await publishSample(drive, true);
  const a = await publishSample(drive);
  const photo = drive.of(data)[1];
  const b = await publishSample(drive);
  const reader = drive.api();
  const all = await reader.discoverJournals();
  assert.deepEqual(all.files, [old.saved, a.saved, b.saved]);
  assert.deepEqual(all.incomplete, new Set());
  const update = await pending(old.vault, old.api, [old.saved.id]);
  const damaged = await old.api.publishJournal(update.record, update.blob, noop);
  drive.files.get(damaged.id).shared = true;
  photo.shared = true;
  const result = await reader.discoverJournals();
  assert.deepEqual(result.files, [old.saved, b.saved]);
  assert.deepEqual(result.incomplete, new Set([old.saved.journalId, a.saved.journalId]));
  assert.deepEqual(await buffer(await reader.downloadJournal(b.saved)), await buffer(b.blob));
  photo.shared = false;
  drive.files.get(a.saved.id).shared = true;
  assert.deepEqual(await reader.discoverJournals(), result);
  drive.of('journal-object-folder-v1')[0].shared = true;
  assert.deepEqual(await reader.discoverJournals(), { files: [old.saved],
    incomplete: new Set([old.saved.journalId, a.saved.journalId, b.saved.journalId]) });
  for (const device of [old, a, b]) device.vault.close();
});

test('file-specific denial stays local to discovery, but auth, throttling and unknown errors stop it', async () => {
  const drive = simulatedDrive();
  const a = await publishSample(drive), b = await publishSample(drive);
  const reader = drive.api();
  const failure = (status, reason) => Response.json({ error: { errors: [{ reason }] } }, { status });
  drive.media = file => file.id === a.saved.id ? failure(403, 'insufficientFilePermissions') : null;
  assert.deepEqual(await reader.discoverJournals(), { files: [b.saved], incomplete: new Set([a.saved.journalId]) });
  const denied = id => id === a.saved.id ? failure(403, 'insufficientFilePermissions') : null;
  drive.metadata = denied;
  await assert.rejects(reader.journalFile(a.saved.id), { code: 'JOURNAL_REMOTE' });
  drive.metadata = null;
  drive.media = () => Response.json({ error: { errors: [
    { reason: 'insufficientFilePermissions' }, { reason: 'userRateLimitExceeded' },
  ] } }, { status: 403 });
  await assert.rejects(reader.discoverJournals(), { status: 403 });
  for (const [status, reason] of [[401], [403, 'rateLimitExceeded'], [403, 'unknown'], [429], [503]]) {
    drive.media = () => failure(status, reason);
    await assert.rejects(reader.discoverJournals(), status === 401 ? { reconnect: true } : { status });
  }
  a.vault.close();
  b.vault.close();
});

test('a removed parent, changed parent or missing parent-only object stops publication after staging', async () => {
  for (const race of ['removed', 'legacy', 'changed', 'missing part']) {
    const drive = simulatedDrive();
    const { vault, saved } = await publishSample(drive, race === 'legacy');
    const api = drive.api(vault);
    const parent = drive.files.get(saved.id);
    const removedPhoto = drive.of(data)[1];
    await vault.save(emptyJournal());
    const next = await pending(vault, api, [saved.id]);
    const before = drive.uploads.length;
    drive.after = file => {
      if (kind(file) !== data) return;
      if (race === 'missing part') removedPhoto.trashed = true;
      else if (race === 'changed') parent.appProperties.revision = crypto.randomUUID();
      else drive.files.delete(saved.id);
    };
    await assert.rejects(api.publishJournal(next.record, next.blob, noop), { code: 'JOURNAL_REMOTE' });
    assert.deepEqual(drive.uploads.slice(before).map(kind), [data]);
    assert.ok(!drive.files.has(next.record.id));
    vault.close();
  }
});

test('incremental-only startup filters unusable historical copies when the current head fails', async () => {
  const drive = simulatedDrive();
  const { vault, api, saved } = await publishSample(drive);
  const reader = drive.api();
  assert.deepEqual(await reader.discoverJournals(), { files: [saved], incomplete: new Set() });
  await vault.save({ ...vault.journal, sessions: [...vault.journal.sessions, sample().sessions[0]] });
  const next = await pending(vault, api, [saved.id]);
  await api.publishJournal(next.record, next.blob, noop);
  drive.of(data).at(-1).trashed = true;
  const incomplete = new Set([saved.journalId]);
  assert.deepEqual(await reader.discoverJournals(), { files: [saved], incomplete });
  drive.of(data)[1].shared = true;
  assert.deepEqual(await reader.discoverJournals(), { files: [], incomplete });
  vault.close();
});

test('staging cannot strand a child when a grandparent goes missing', async () => {
  const drive = simulatedDrive();
  const { vault, api, saved } = await publishSample(drive);
  await vault.save(emptyJournal());
  const next = await pending(vault, api, [saved.id]);
  const parent = await api.publishJournal(next.record, next.blob, noop);
  await vault.save(sample());
  const child = await pending(vault, api, [parent.id]);
  drive.after = () => drive.files.delete(saved.id);
  await assert.rejects(api.publishJournal(child.record, child.blob, noop), { code: 'MISSING_VERSION' });
  assert.ok(!drive.files.has(child.record.id));
  vault.close();
});

test('guarded writes start immediately and only the version manifest marks a possible commit', async () => {
  globalThis.indexedDB = storage();
  const drive = simulatedDrive(), vault = await create(password, sample());
  const api = drive.api(vault), { record, blob } = await pending(vault, api);
  const calls = [];
  let starts = 0, allowCommit = false, inGuard = false;
  drive.startWrite = () => {
    assert.ok(inGuard);
    starts++;
  };
  const blocked = new Error('Synthetic stale checkpoint');
  async function verify(start, sendsBytes) {
    assert.equal(typeof start, 'function');
    calls.push(sendsBytes);
    if (sendsBytes && !allowCommit) throw blocked;
    const before = starts;
    inGuard = true;
    const result = start();
    inGuard = false;
    assert.equal(starts, before + 1);
    return result;
  }
  verify.supportsDispatch = true;
  await assert.rejects(api.publishJournal(record, blob, verify), error => error === blocked);
  assert.deepEqual(calls, [false, false, false, false, false, true]);
  assert.equal(starts, 5);
  assert.equal(drive.of(version).length, 0);
  allowCommit = true;
  calls.length = 0;
  const saved = await api.publishJournal(record, blob, verify);
  assert.deepEqual(calls, [true]);
  assert.equal(starts, 6);
  calls.length = 0;
  assert.deepEqual(await api.publishJournal(record, blob, verify), saved);
  assert.deepEqual(calls, []);
  vault.close();
});

test('optional supersession survives discovery, absent late writes, retries and restore, with strict identity', async () => {
  const drive = simulatedDrive();
  const { vault, api, saved } = await publishSample(drive);
  await vault.save(emptyJournal());
  const { record, blob } = await pending(vault, api, [saved.id]);
  const attempts = drive.uploads.length;
  for (const supersedes of [null, '', 'bad/id', record.id, saved.id]) {
    await assert.rejects(api.publishJournal({ ...record, supersedes }, blob, noop), { code: 'JOURNAL_REMOTE' });
  }
  assert.equal(drive.uploads.length, attempts);
  record.supersedes = await api.reserveJournalId();
  record.supersededIds = [await api.reserveJournalId(), await api.reserveJournalId()];
  const replacement = await api.publishJournal(record, blob, noop);
  assert.equal(replacement.supersedes, record.supersedes);
  assert.deepEqual(replacement.supersededIds, record.supersededIds);
  const file = drive.files.get(record.id);
  assert.equal(file.appProperties.supersedes, record.supersedes);
  assert.equal(JSON.parse(file.bytes).supersedes, record.supersedes);
  const reader = drive.api();
  assert.deepEqual((await reader.discoverJournals()).files, [saved, replacement]);
  assert.deepEqual((await journalGraph(reader, saved.journalId)).heads, [replacement]);
  assert.deepEqual(await reader.journalFile(record.id), replacement);
  assert.deepEqual(await buffer(await reader.downloadJournal(replacement)), await buffer(blob));
  assert.deepEqual(await api.publishJournal(record, blob, noop), replacement);
  const wrong = { ...record, supersedes: 'other-reserved-id' };
  await assert.rejects(api.publishJournal(wrong, blob, noop), { code: 'JOURNAL_REMOTE' });
  await assert.rejects(reader.downloadJournal(wrong), { code: 'JOURNAL_REMOTE' });
  file.appProperties.supersedes = wrong.supersedes;
  await assert.rejects(reader.journalFile(record.id), { code: 'JOURNAL_REMOTE' });
  await assert.rejects(reader.listJournals(record.journalId), { code: 'JOURNAL_REMOTE' });
  assert.deepEqual((await reader.discoverJournals()).incomplete, new Set([record.journalId]));
  vault.close();
});
