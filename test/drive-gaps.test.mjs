import assert from 'node:assert/strict';
import test from 'node:test';
import { describeGraph, journalGraph } from '../src/journal-sync-engine.mjs';
import { createJournalSync } from '../src/journal-sync.mjs';
import { create, restore } from '../src/vault.mjs';
import { emptyJournal } from '../src/shared.mjs';
import { copyLabel, hasFullInDrive, onlySmaller } from '../src/photo-copies.mjs';
import { device, linkedFixture, memoryDatabase, owner, password, session, simulatedDrive } from './fixtures/journal-drive.mjs';

const notes = item => item.store.get().sessions.map(row => row.notes).sort();

async function setup(...rows) {
  const cloud = simulatedDrive();
  const journal = emptyJournal();
  journal.sessions.push(...rows);
  const database = globalThis.indexedDB = memoryDatabase();
  const first = await device(await create(password, journal), database, cloud, null);
  assert.equal((await first.sync()).kind, 'synced');
  return { cloud, first };
}
async function join(cloud, id) {
  const { heads } = await journalGraph(cloud.api(), id);
  assert.equal(heads.length, 1);
  const database = globalThis.indexedDB = memoryDatabase();
  return device(await restore(await cloud.api().downloadJournal(heads[0]), password), database, cloud, heads[0].id);
}
const edit = (item, change) => item.store.update(change);
const add = (item, day, text) => edit(item, next => { next.sessions.push(session(day, text)); });
async function settle(...items) {
  for (let i = 0; i < 8; i++) {
    const kinds = [];
    for (const item of items) kinds.push((await item.sync()).kind);
    if (kinds.every(kind => kind === 'synced')) return;
  }
  assert.fail('devices did not settle');
}
const head = async item => (await item.persistence.read()).head;

test('deleting old versions in Drive stops neither device nor a new one', async () => {
  const { cloud, first } = await setup(session('01', 'one'));
  const oldest = await head(first);
  await add(first, '02', 'two');
  await first.sync();
  const middle = await head(first);
  const second = await join(cloud, first.vault.journalId);
  await add(first, '03', 'three');
  await settle(first, second);
  cloud.files.delete(middle);
  await add(second, '04', 'four');
  await settle(second, first);
  // The first version is a loose end now and must not come back as a rival.
  assert.ok(cloud.files.has(oldest));
  assert.equal((await journalGraph(cloud.api(), first.vault.journalId)).heads.length, 1);
  const third = await join(cloud, first.vault.journalId);
  await settle(third);
  for (const item of [first, second, third]) assert.deepEqual(notes(item), ['four', 'one', 'three', 'two']);
  for (const item of [first, second, third]) item.vault.close();
});

test('a device whose last version was deleted saves the whole journal again', async () => {
  const { cloud, first } = await setup(session('01', 'one'), session('02', 'two'));
  cloud.files.delete(await head(first));
  assert.equal(cloud.files.size, 0);
  assert.equal((await first.sync()).kind, 'synced');
  assert.equal(cloud.files.size, 1);
  const second = await join(cloud, first.vault.journalId);
  assert.deepEqual(notes(second), ['one', 'two']);
  // Once is enough.
  await first.sync();
  assert.equal(cloud.puts.length, 2);
  for (const item of [first, second]) item.vault.close();
});

test('an interrupted upload whose parent is deleted meanwhile still arrives', async () => {
  const { cloud, first } = await setup(session('01', 'one'));
  await add(first, '02', 'two');
  cloud.interrupt();
  await assert.rejects(first.sync(), { code: 'REQUEST_FAILED' });
  cloud.files.clear();
  cloud.recover();
  await settle(first);
  const second = await join(cloud, first.vault.journalId);
  assert.deepEqual(notes(second), ['one', 'two']);
  for (const item of [first, second]) item.vault.close();
});

test('deletions and edits on both sides of a deleted version survive', async () => {
  const { cloud, first } = await setup(session('01', 'one'), session('02', 'two'), session('03', 'three'));
  const second = await join(cloud, first.vault.journalId);
  await settle(second, first);
  await edit(first, next => { next.sessions = next.sessions.filter(row => row.notes !== 'one'); });
  await edit(second, next => { next.sessions.find(row => row.notes === 'two').notes = 'two, edited'; });
  await add(second, '04', 'four');
  // The version both devices started from is gone before either one uploads.
  cloud.files.clear();
  await settle(first, second);
  for (const item of [first, second]) assert.deepEqual(notes(item), ['four', 'three', 'two, edited']);
  for (const item of [first, second]) item.vault.close();
});

test('a newer version from another device wins over saving an unchanged journal again', async () => {
  const { cloud, first } = await setup(session('01', 'one'));
  const second = await join(cloud, first.vault.journalId);
  await settle(second);
  const old = await head(first);
  await add(second, '02', 'two');
  await second.sync();
  cloud.files.delete(old);
  const { length } = cloud.puts;
  assert.equal((await first.sync()).kind, 'synced');
  assert.deepEqual(notes(first), ['one', 'two']);
  assert.equal(cloud.puts.length, length);
  for (const item of [first, second]) item.vault.close();
});

test('versions without a list of older ones keep their order by time across a gap', () => {
  const minute = 60_000;
  const graph = (list, known) => describeGraph(new Map(list.map(item => [item.id, item])), known).heads.map(item => item.id);
  const old = { id: 'old', parents: [], created: 0 };
  const gap = { id: 'gap', parents: ['deleted'], created: 60 * minute };
  assert.deepEqual(graph([old, gap]), ['gap']);
  assert.deepEqual(graph([old, { ...gap, older: ['deleted', 'old'] }]), ['gap']);
  // Never guess against what is known: a listed order, this device's own
  // version, or two versions saved at about the same time.
  assert.deepEqual(graph([old, { ...gap, older: ['deleted'] }]), ['gap', 'old']);
  assert.deepEqual(graph([old, gap], { own: ['old'] }), ['gap', 'old']);
  assert.deepEqual(graph([old, { ...gap, created: minute }]), ['gap', 'old']);
  assert.deepEqual(graph([old, gap], { lineage: new Map([['deleted', ['other']]]) }), ['gap', 'old']);
});

test('the list of older versions fits the limits Drive sets for private properties', async () => {
  const { cloud, first } = await setup(session('01', 'one'));
  for (let i = 0; i < 70; i++) {
    await edit(first, next => { next.sessions[0].notes = 'edit ' + i; });
    await first.sync();
  }
  for (const { appProperties } of cloud.files.values()) {
    const entries = Object.entries(appProperties);
    assert.ok(entries.length <= 30);
    for (const [key, value] of entries) assert.ok(Buffer.byteLength(key + value) <= 124, key);
  }
  first.vault.close();
});

// Photos are stored as readable JPEGs. The encrypted versions point to them.
const front = (item, index) => item.store.get().sessions[index].photos.front;
async function run(...works) {
  for (let i = 0; i < 12; i++) {
    const kinds = [];
    for (const work of works) {
      try { kinds.push((await work()).kind); }
      catch (error) { if (error.code !== 'LOCAL_EDIT') throw error; kinds.push('again'); }
    }
    if (kinds.every(kind => kind === 'synced')) return;
  }
  assert.fail('devices did not settle');
}
async function readable(t) {
  const lab = await linkedFixture(t);
  await lab.enable();
  await run(lab.sync);
  const jpegs = () => [...lab.photos.files.values()].filter(file => file.mimeType === 'image/jpeg' && !file.trashed);
  const jpegOf = (item, index) => lab.photos.files.get(front(item, index).remote.fileId);
  const removeJpeg = (item, index, trash) => {
    const file = jpegOf(item, index);
    if (trash) file.trashed = true; else lab.photos.files.delete(file.id);
    return file;
  };
  return { ...lab, jpegs, removeJpeg };
}

// How large photos may stay on the device that syncs next.
function localSize(t, read) {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: read } });
  t.after(() => { delete globalThis.localStorage; });
}

// The person's answer to the question about photos deleted in Drive.
async function answer(item, choice) {
  const state = await item.persistence.read();
  assert.ok(state.gone.length, 'no question');
  await item.persistence.write(state, { ...state, gone: [], [choice]: [...(state[choice] ?? []), ...state.gone] });
}

for (const trash of [false, true]) {
  test('a photo ' + (trash ? 'in Drive Trash' : 'deleted for good') + ' stays deleted until the person wants it back', async t => {
    const { first, sync, join, removeJpeg, jpegs } = await readable(t);
    const id = front(first, 0).remote.sourceId;
    removeJpeg(first, 0, trash);
    await first.store.update(next => { next.sessions[1].notes = 'Written afterwards'; next.sessions.push(session('09', 'New check-in')); });
    await run(sync);
    // Everything else syncs. The photo stays here and is not sent again.
    assert.equal(first.store.get().sessions.length, 3);
    assert.equal(jpegs().length, 2);
    assert.deepEqual((await first.persistence.read()).gone, [id]);
    const missing = [];
    const second = await join(missing);
    assert.equal(missing.length, 1);
    assert.deepEqual(notes(second), notes(first));
    await answer(first, 'left');
    await first.store.update(next => { next.sessions[1].notes = 'Later'; });
    await run(sync);
    assert.equal(jpegs().length, 2);
    assert.deepEqual((await first.persistence.read()).gone, []);
    assert.ok(front(first, 0).blob.size > 0);
  });
}

test('a deleted photo that the person wants back is saved once in its smaller version', async t => {
  const { first, sync, join, removeJpeg, jpegs } = await readable(t);
  removeJpeg(first, 0);
  await run(sync);
  await answer(first, 'restore');
  await run(sync);
  assert.ok(onlySmaller(front(first, 0)));
  assert.equal(copyLabel(front(first, 0)), 'Only a smaller photo left');
  assert.equal(hasFullInDrive(front(first, 0)), false);
  assert.equal(jpegs().length, 2);
  const second = await join();
  await run(second.run);
  assert.ok(onlySmaller(front(second, 0)));
});

test('when every photo is gone the folder was lost, and all come back without a question', async t => {
  const { first, sync, removeJpeg, jpegs } = await readable(t);
  removeJpeg(first, 0);
  removeJpeg(first, 1);
  await run(sync);
  assert.equal(jpegs().length, 2);
  assert.ok(!(await first.persistence.read()).gone?.length);
});

test('an interrupted return of a lost folder goes on without a question', async t => {
  // This device keeps photos in full size, so they stay recognizable.
  localSize(t, () => '0');
  const { first, api, photos, sync, jpegs } = await readable(t);
  for (const { id } of jpegs()) photos.files.delete(id);
  const { upload } = api;
  let failed = false;
  api.upload = async (items, ...rest) => {
    if (failed) return upload(items, ...rest);
    failed = true;
    await upload(items.slice(0, 1), ...rest);
    throw Error('offline');
  };
  await assert.rejects(async () => { for (let i = 0; i < 6; i++) await sync().catch(error => { if (error.code !== 'LOCAL_EDIT') throw error; }); }, /offline/);
  assert.equal(jpegs().length, 1);
  await run(sync);
  assert.equal(jpegs().length, 2);
  assert.ok(!(await first.persistence.read()).gone?.length);
});

test('a photo that was left deleted stays so when the others are lost', async t => {
  const { first, sync, removeJpeg, jpegs } = await readable(t);
  await first.store.update(next => { const row = session('11', 'third'); row.photos.front.blob = new Blob(['third '.repeat(900)], { type: 'image/jpeg' }); next.sessions.push(row); });
  await run(sync);
  removeJpeg(first, 0);
  await run(sync);
  await answer(first, 'left');
  removeJpeg(first, 1);
  removeJpeg(first, 2);
  await run(sync);
  assert.equal(jpegs().length, 2);
});

test('the only photo comes back without a question when its folder was replaced', async t => {
  const { first, sync, removeJpeg, jpegs } = await readable(t);
  await first.store.update(next => { next.sessions.pop(); });
  await run(sync);
  const before = jpegs().length;
  removeJpeg(first, 0);
  const state = await first.persistence.read();
  await first.persistence.write(state, { ...state, notices: [{ kind: 'folder', waiting: true }] });
  await first.store.update(next => { next.sessions[0].notes = 'Afterwards'; });
  await run(sync);
  assert.equal(jpegs().length, before);
  assert.ok(!(await first.persistence.read()).gone?.length);
});

test('a full photo that returns from Drive Trash ends the question', async t => {
  const { first, sync, removeJpeg, jpegs } = await readable(t);
  const file = removeJpeg(first, 0, true);
  await run(sync);
  assert.equal((await first.persistence.read()).gone.length, 1);
  file.trashed = false;
  await run(sync);
  assert.ok(hasFullInDrive(front(first, 0)));
  assert.equal(front(first, 0).remote.fileId, file.id);
  assert.equal(jpegs().length, 2);
  assert.deepEqual((await first.persistence.read()).gone, []);
});

test('a full photo on this device is not sent again without an answer either', async t => {
  const { first, sync, photos, jpegs } = await readable(t);
  await first.store.update(next => {
    const row = session('10', 'Full photo here');
    row.photos.front.blob = new Blob(['full photo '.repeat(900)], { type: 'image/jpeg' });
    next.sessions.push(row);
  });
  const before = new Set(jpegs());
  // This device keeps photos in full size.
  localSize(t, () => '0');
  await run(sync);
  const [added] = jpegs().filter(file => !before.has(file));
  photos.files.delete(added.id);
  await run(sync);
  await first.store.update(next => { next.sessions[2].notes = 'Edited'; });
  await run(sync);
  assert.deepEqual(jpegs().filter(file => !before.has(file)), []);
  await answer(first, 'restore');
  await run(sync);
  const [again] = jpegs().filter(file => !before.has(file));
  assert.notEqual(again.id, added.id);
  assert.equal(again.sha256Checksum, added.sha256Checksum);
  assert.equal(copyLabel(front(first, 2)), '');
});

test('the full photo on one device replaces the smaller version another device saved first', async t => {
  const { first, sync, join, removeJpeg, jpegs } = await readable(t);
  const second = await join();
  let edge = '1024';
  localSize(t, () => edge);
  const onFirst = () => { edge = '1024'; return sync(); }, onSecond = () => { edge = '0'; return second.run(); };
  const full = front(second, 0).blob;
  assert.ok(full.size > 1000);
  removeJpeg(first, 0);
  await run(onFirst);
  await answer(first, 'restore');
  await run(onFirst);
  assert.ok(onlySmaller(front(first, 0)));
  await run(onSecond, onFirst);
  assert.equal(front(second, 0).blob.size, full.size);
  assert.ok(hasFullInDrive(front(first, 0)));
  assert.ok(jpegs().some(file => Number(file.size) === full.size && file.appProperties.photoId === front(first, 0).remote.sourceId));
});

test('a new device opens a journal with a lost photo and gets the photo when its file returns', async t => {
  const { api, first, join, removeJpeg, sync } = await readable(t);
  const reports = first.store.get().reports;
  assert.deepEqual(reports, []);
  const file = removeJpeg(first, 0, true);
  await assert.rejects(join(), { code: 'MISSING_PHOTO' });
  const missing = [];
  const second = await join(missing);
  assert.equal(missing.length, 1);
  assert.equal(copyLabel(front(second, 0)), 'Photo missing');
  assert.deepEqual(second.store.get().sessions.map(row => row.notes), first.store.get().sessions.map(row => row.notes));
  // Its own changes sync, and the marker is never stored as if it were the photo.
  await second.store.update(next => { next.sessions[1].notes = 'From the new device'; });
  await run(second.run);
  assert.equal((await api.list()).length, 1);
  file.trashed = false;
  await run(second.run);
  assert.ok(hasFullInDrive(front(second, 0)));
  await run(sync, second.run);
  assert.equal(first.store.get().sessions[1].notes, 'From the new device');
  assert.ok(hasFullInDrive(front(first, 0)));
});

test('the smaller version of another device replaces a missing photo', async t => {
  const { first, join, removeJpeg, sync } = await readable(t);
  removeJpeg(first, 0);
  const second = await join([]);
  await run(sync);
  await answer(first, 'restore');
  await run(sync, second.run);
  assert.ok(onlySmaller(front(second, 0)));
  assert.equal(front(second, 0).blob.size, front(first, 0).blob.size);
});

test('a shared JPEG names the photo and a late list is not mistaken for a deletion', async t => {
  const { first, photos, sync, removeJpeg } = await readable(t);
  const file = photos.files.get(front(first, 0).remote.fileId);
  file.shared = true;
  await assert.rejects(sync(), error => error.code === 'PHOTO_SHARED' && /Front of 2026-11-01/.test(error.message));
  file.shared = false;
  const { files } = photos;
  const values = files.values.bind(files);
  t.mock.method(files, 'values', () => [...values()].filter(item => item !== file)[Symbol.iterator]());
  await assert.rejects(sync(), { code: 'PHOTO_LIST' });
  assert.ok(hasFullInDrive(front(first, 0)));
  t.mock.restoreAll();
  removeJpeg(first, 0);
  await run(sync);
});

function engineFor(t, item, api, measure) {
  // The page measures photos with the browser's own decoder.
  globalThis.createImageBitmap = async blob => ({ width: await measure(blob), height: 1, close() {} });
  t.after(() => { delete globalThis.createImageBitmap; });
  const engine = createJournalSync({ vault: item.vault, store: item.store, persistence: item.persistence,
    drive: { connection: owner }, connect: () => api });
  t.after(() => engine.close());
  return engine;
}
async function finish(engine) {
  for (let i = 0; i < 10; i++) {
    await engine.run();
    if (engine.read().result.kind === 'synced') return;
  }
  assert.fail(JSON.stringify(engine.read().result));
}

test('a journal with encrypted photos asks once, keeps them on no, and stores each photo once on yes', async t => {
  const { first, api, cloud, photos, measure } = await linkedFixture(t);
  // This device keeps full photos, so the browser needs no picture encoder.
  localSize(t, () => '0');
  const engine = engineFor(t, first, api, measure);
  const jpegs = () => [...photos.files.values()].filter(file => file.mimeType === 'image/jpeg');
  await finish(engine);
  assert.equal(engine.read().asksPhotos, true);
  assert.equal(jpegs().length, 1);
  await engine.keepEncryptedPhotos();
  assert.equal(engine.read().asksPhotos, false);
  await first.store.update(next => { next.sessions[0].notes = 'Still encrypted'; });
  await finish(engine);
  assert.equal(jpegs().length, 1);
  assert.ok(![...cloud.files.values()].some(file => file.appProperties.linkedDigest));
  // The Drive sync page still offers it. Photos come before the version that names them.
  const publish = api.publishJournal;
  let ready;
  api.publishJournal = (record, ...rest) => { if (record.linked) ready ??= jpegs().length; return publish(record, ...rest); };
  await engine.useOrdinaryPhotos();
  await finish(engine);
  assert.equal(ready, 2);
  assert.equal(jpegs().length, 2);
  assert.equal(engine.read().asksPhotos, false);
  const { old } = engine.read().inventory;
  assert.equal(old.count, 3);
  assert.ok(old.bytes > 90_000);
  // Nothing is moved before the person says so.
  assert.equal([...cloud.files.values()].filter(file => file.trashed).length, 0);
  await engine.moveOld();
  assert.equal([...cloud.files.values()].filter(file => file.trashed).length, 3);
  await finish(engine);
  assert.equal(engine.read().inventory.old.count, 0);
});

test('another device follows the choice of ordinary photos by itself, and says so', async t => {
  const { first, enable, sync, api, measure, cloud, photos } = await linkedFixture(t);
  const second = await join(cloud, first.vault.journalId);
  const saved = await second.persistence.read();
  await second.persistence.write(saved, { ...saved, publisherId: 'publisher' });
  await add(second, '08', 'from the second device');
  await enable();
  await run(sync);
  localSize(t, () => '0');
  const engine = engineFor(t, second, api, measure);
  await finish(engine);
  assert.equal(engine.read().readable, true);
  assert.ok(engine.read().notices.some(item => item.kind === 'ordinary'));
  await run(sync);
  assert.ok(notes(first).includes('from the second device'));
  assert.equal([...photos.files.values()].filter(file => file.mimeType === 'image/jpeg').length, 3);
  second.vault.close();
});

test('the answers about a deleted photo work from the page', async t => {
  const { first, sync, api, measure, removeJpeg, jpegs } = await readable(t);
  localSize(t, () => '0');
  const file = removeJpeg(first, 0, true);
  const engine = engineFor(t, first, api, measure);
  await finish(engine);
  assert.equal(engine.read().gone.length, 1);
  assert.equal(copyLabel(front(first, 0)), 'Deleted in Drive');
  assert.equal(hasFullInDrive(front(first, 0)), false);
  await engine.leaveDeleted();
  await finish(engine);
  assert.deepEqual(engine.read().gone, []);
  assert.equal(copyLabel(front(first, 0)), 'Deleted in Drive');
  assert.equal(file.trashed, true);
  assert.equal(jpegs().length, 1);
  await run(sync);
});
