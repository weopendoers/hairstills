import assert from 'node:assert/strict';
import test from 'node:test';
import { savePictures } from '../src/journal-sync-engine.mjs';
import { createJournalSync } from '../src/journal-sync.mjs';
import { latestPhotos, linkPhotos, pictures, repairLinks, sameJournal } from '../src/linked-photos.mjs';
import { copyLabel, copyNote, hasFullInDrive, isAbsent, isMissing, photoIdentity, smallerId } from '../src/photo-copies.mjs';
import { changeJournalPassword } from '../src/password-change.mjs';
import { createPhotoLoader } from '../src/photo-loader.mjs';
import { emptyJournal } from '../src/shared.mjs';
import { inspectBackup } from '../src/vault.mjs';
import { jpeg, linkedFixture, owner, password, session } from './fixtures/journal-drive.mjs';

const byDate = item => new Map(item.store.get().sessions.map(row => [row.date.slice(-2), row]));
const absent = item => [...byDate(item)].filter(([, row]) => isAbsent(row.photos.front)).map(([day]) => day).sort();
const files = photos => [...photos.files.values()].filter(file => file.mimeType === 'image/jpeg' && !file.trashed);
const media = ({ photos }) => photos.state.calls.filter(({ url }) => url.searchParams.get('alt') === 'media').length;
async function run(...works) {
  for (let i = 0; i < 10; i++) {
    const kinds = [];
    for (const work of works) {
      try { kinds.push((await work()).kind); }
      catch (error) { if (error.code !== 'LOCAL_EDIT') throw error; kinds.push('again'); }
    }
    if (kinds.every(kind => kind === 'synced')) return;
  }
  assert.fail('devices did not settle');
}
// One device with eight check-ins in Drive and a new one that opened them.
async function two(t) {
  const lab = await linkedFixture(t, { more: 6 });
  await lab.enable();
  await run(lab.sync);
  const before = media(lab);
  const second = await lab.join(undefined, latestPhotos);
  return { ...lab, second, fetched: media(lab) - before, writes: () => lab.photos.state.writes.length };
}
// The loader of one device with its ways to fail.
function loaderFor(t, lab, item, change = {}) {
  const life = new AbortController();
  t.after(() => life.abort());
  const state = { online: true, account: owner, held: false };
  const loader = createPhotoLoader({
    store: item.store, storageId: 'fictional', signal: life.signal, account: () => state.account,
    connect: () => lab.api, disconnect: () => { state.account = null; }, check() {}, online: () => state.online,
    measure: lab.measure, encode: async () => jpeg(),
    commit: changes => savePictures({ vault: item.vault, store: item.store, persistence: item.persistence, changes, signal: life.signal }),
    ...change,
  });
  return { loader, state };
}

test('a new device opens every check-in and only the photos of the latest five', async t => {
  const lab = await two(t), { second, first } = lab;
  assert.equal(lab.fetched, 5);
  assert.equal(second.store.get().sessions.length, 8);
  assert.deepEqual(second.store.get().sessions.map(row => row.notes), first.store.get().sessions.map(row => row.notes));
  assert.deepEqual(absent(second), ['01', '02', '03']);
  const { photos: { front } } = byDate(second).get('01');
  // Neither lost, nor deleted, nor a copy that is merely smaller.
  assert.equal(isMissing(front), false);
  assert.equal(copyLabel(front) + copyNote(front), '');
  assert.equal(hasFullInDrive(front), false);
  assert.equal(photoIdentity(front), photoIdentity(byDate(first).get('01').photos.front));
});

test('photos that are not here yet are no edit, no deletion and no upload', async t => {
  const lab = await two(t), { second, first } = lab;
  const writes = lab.writes(), before = lab.cloud.puts.length;
  await run(second.run);
  assert.equal(lab.writes(), writes);
  assert.equal(lab.cloud.puts.length, before);
  await second.store.update(next => {
    next.sessions.find(row => row.date.endsWith('01')).notes = 'Changed on the new phone';
    const row = session('20', 'New here');
    row.photos.front.blob = new Blob(['new '.repeat(900)], { type: 'image/jpeg' });
    next.sessions.push(row);
  });
  const own = [...pictures(first.store.get())].map(({ photo }) => [photo.id, photo.blob.size]);
  await run(second.run, lab.sync);
  // Only the new photo went to Drive. The other device keeps all of its own.
  assert.equal(files(lab.photos).length, 9);
  assert.equal(byDate(first).get('01').notes, 'Changed on the new phone');
  for (const [id, size] of own) assert.ok([...pictures(first.store.get())].some(({ photo }) => photo.id === id && photo.blob.size === size));
  assert.deepEqual(absent(first), []);
  assert.deepEqual(absent(second), ['01', '02', '03']);
  const state = await second.persistence.read();
  assert.ok(!state.gone?.length && !state.notices?.length);
  // A third device reads the whole journal with every real photo.
  const third = await lab.join();
  assert.deepEqual(absent(third), []);
  assert.ok([...pictures(third.store.get())].every(({ photo }) => photo.blob.size > 1000));
});

test('an existing device keeps its photos and gets an old check-in without its photo', async t => {
  const lab = await two(t), { second, first } = lab;
  await second.store.update(next => {
    for (const [day, notes] of [['21', 'New one'], ['01', 'Added late']]) {
      const row = session(day, notes);
      if (day === '01') row.date = '2025-01-01';
      row.photos.front.blob = new Blob([notes.repeat(300)], { type: 'image/jpeg' });
      next.sessions.push(row);
    }
  });
  await run(second.run, lab.sync);
  const row = notes => first.store.get().sessions.find(item => item.notes === notes);
  assert.equal(isAbsent(row('New one').photos.front), false);
  assert.equal(isAbsent(row('Added late').photos.front), true);
  assert.equal([...pictures(first.store.get())].filter(({ photo }) => isAbsent(photo)).length, 1);
});

test('a photo deleted in Drive before it came here is called missing and asks nothing', async t => {
  const lab = await two(t), { second } = lab;
  const gone = byDate(second).get('01').photos.front.remote.fileId;
  const file = lab.photos.files.get(gone);
  file.trashed = true;
  await run(second.run);
  assert.equal(isMissing(byDate(second).get('01').photos.front), true);
  assert.deepEqual(absent(second), ['02', '03']);
  const state = await second.persistence.read();
  assert.ok(!state.gone?.length);
  assert.deepEqual(state.notices.map(({ kind }) => kind), ['missing']);
  // It returns when the person restores it in Drive.
  file.trashed = false;
  await run(second.run);
  assert.equal(isMissing(byDate(second).get('01').photos.front), false);
});

test('photos that are not here do not hide that a single photo was deleted', async t => {
  const lab = await two(t), { second } = lab;
  for (const day of ['07', '08']) lab.photos.files.delete(byDate(second).get(day).photos.front.remote?.fileId ??
    files(lab.photos).find(file => file.appProperties.photoId === photoIdentity(byDate(second).get(day).photos.front)).id);
  await run(second.run);
  assert.equal((await second.persistence.read()).gone.length, 2);
  assert.deepEqual(absent(second), ['01', '02', '03']);
});

test('a lost folder brings back what this device has and never a stand-in', async t => {
  const lab = await two(t), { second } = lab;
  await run(second.run);
  for (const { id } of files(lab.photos)) lab.photos.files.delete(id);
  await run(second.run);
  assert.equal(files(lab.photos).length, 5);
  assert.deepEqual(absent(second), []);
  assert.equal([...byDate(second).values()].filter(row => isMissing(row.photos.front)).length, 3);
  // The other device still has them, so they return everywhere.
  await run(lab.sync, second.run);
  assert.equal([...byDate(second).values()].filter(row => isMissing(row.photos.front)).length, 0);
});

test('Keep both copies the photo from Drive, not its stand-in', async t => {
  const lab = await two(t), { second, first } = lab;
  await run(second.run);
  const change = (item, notes, condition) => item.store.update(next => {
    const row = next.sessions.find(entry => entry.date.endsWith('01'));
    Object.assign(row, { notes, condition });
  });
  await change(first, 'First', 'wet');
  await run(lab.sync);
  await change(second, 'Second', 'damp');
  let step;
  for (let i = 0; i < 6 && step?.kind !== 'conflict'; i++) step = await second.run();
  assert.equal(step.kind, 'conflict');
  const choices = { [step.checkIns[0].id]: 'both' };
  const uploads = () => files(lab.photos).map(file => file.size);
  const before = uploads().length;
  try { await second.sync({ ...step, choices }, { api: lab.api, measure: lab.measure, encode: async () => jpeg() }); }
  catch (error) { if (error.code !== 'LOCAL_EDIT') throw error; }
  await run(second.run, lab.sync);
  assert.equal(second.store.get().sessions.length, 9);
  assert.equal(uploads().length, before + 1);
  assert.ok(uploads().every(size => Number(size) > 5000), 'a stand-in reached Drive');
});

test('an answer still counts when a photo arrives after the question', async t => {
  const lab = await two(t), { second, first } = lab;
  await run(second.run);
  const change = (item, notes) => item.store.update(next => {
    next.sessions.find(row => row.date.endsWith('01')).notes = notes;
  });
  await change(first, 'First');
  await run(lab.sync);
  await change(second, 'Second');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '0' } });
  globalThis.createImageBitmap = async blob => ({ width: await lab.measure(blob), height: 1, close() {} });
  t.after(() => { delete globalThis.localStorage; delete globalThis.createImageBitmap; });
  const engine = createJournalSync({ vault: second.vault, store: second.store, persistence: second.persistence,
    drive: { connection: owner }, connect: () => lab.api });
  t.after(() => engine.close());
  for (let i = 0; i < 6 && engine.read().result.kind !== 'conflict'; i++) await engine.run();
  const { question } = engine.read();
  assert.equal(question.checkIns.length, 1);
  assert.equal(await engine.photos.ensure(null), 0);
  await engine.photos.save();
  assert.deepEqual(absent(second), []);
  assert.notEqual(second.vault.revision, question.revision);
  const { revision, versions, parent } = question;
  await engine.run({ revision, versions, parent, choices: { [question.checkIns[0].id]: 'both' } });
  for (let i = 0; i < 6 && engine.read().result.kind !== 'synced'; i++) await engine.run();
  assert.equal(engine.read().question, null);
  assert.match(byDate(second).get('01').notes, /First[^]*Second|Second[^]*First/);
});

test('a fetched photo is kept here without becoming an edit', async t => {
  const lab = await two(t), { second } = lab;
  await run(second.run);
  const { loader } = loaderFor(t, lab, second);
  const before = second.store.get(), { front } = byDate(second).get('01').photos, puts = lab.cloud.puts.length;
  assert.equal(await loader.ensure([front]), 0);
  const saved = byDate(second).get('01').photos.front;
  assert.equal(isAbsent(saved), false);
  assert.equal(photoIdentity(saved), photoIdentity(front));
  assert.ok(sameJournal(before, second.store.get()));
  // A page that still holds the earlier photo gets the picture as well.
  assert.equal(loader.picture(front), saved.blob);
  const state = await second.persistence.read();
  assert.equal(state.revision, second.vault.revision);
  assert.equal(state.applying, null);
  await run(second.run);
  assert.equal(lab.cloud.puts.length, puts);
});

test('an edit in progress stays an edit while photos arrive', async t => {
  const lab = await two(t), { second, first } = lab;
  await run(second.run);
  const { loader } = loaderFor(t, lab, second);
  await second.store.update(next => { next.sessions[0].notes = 'Not sent yet'; });
  await loader.ensure(null);
  assert.deepEqual(absent(second), []);
  await run(second.run, lab.sync);
  assert.ok(first.store.get().sessions.some(row => row.notes === 'Not sent yet'));
});

test('a draft shows the same photo as its check-in', async t => {
  const lab = await two(t), { second } = lab;
  const row = byDate(second).get('01');
  await second.store.update(next => { next.draft = { ...row, photos: { front: { ...row.photos.front } }, notes: 'Unfinished' }; });
  const { loader } = loaderFor(t, lab, second);
  await loader.ensure(null);
  const { draft } = second.store.get();
  assert.equal(draft.photos.front.id, byDate(second).get('01').photos.front.id);
  assert.equal(draft.notes, 'Unfinished');
});

test('without internet or Drive a photo waits and then loads by itself', async t => {
  const lab = await two(t), { second } = lab;
  const { loader, state } = loaderFor(t, lab, second);
  const page = new AbortController(), seen = [];
  const { front } = byDate(second).get('02').photos;
  state.online = false;
  loader.watch(front, blob => seen.push(blob), page.signal, true);
  assert.deepEqual(loader.status(), { reason: 'offline', count: 1 });
  await assert.rejects(loader.bytes(front), { reason: 'offline' });
  assert.equal(await loader.ensure(null), 3);
  state.online = true;
  state.account = null;
  assert.equal(loader.status().reason, 'connect');
  state.account = owner;
  loader.wake();
  for (let i = 0; i < 100 && !seen.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(seen.length, 1);
  assert.ok(seen[0].size);
  assert.equal(loader.status(), null);
  page.abort();
});

test('one broken answer stops one photo and says so', async t => {
  const lab = await two(t), { second } = lab;
  const { front } = byDate(second).get('01').photos;
  const { download } = lab.api;
  const { loader } = loaderFor(t, lab, second, { connect: () => ({ ...lab.api, download: row => {
    if (row.photoId === photoIdentity(front)) throw Error('Fictional outage');
    return download(row);
  } }) });
  assert.equal(await loader.ensure(null), 1);
  assert.deepEqual(absent(second), ['01']);
  assert.equal(loader.reason(front), 'failed');
});

test('while an edit is open, photos show but the journal waits', async t => {
  const lab = await two(t), { second } = lab;
  const { loader } = loaderFor(t, lab, second);
  const { front } = byDate(second).get('01').photos;
  loader.hold(true);
  assert.ok((await loader.bytes(front)).size);
  await loader.save();
  assert.deepEqual(absent(second), ['01', '02', '03']);
  loader.hold(false);
  await loader.save();
  assert.deepEqual(absent(second), ['02', '03']);
});

test('the full photo replaces the smaller copy and stays', async t => {
  const lab = await two(t), { second } = lab;
  await run(second.run);
  const { loader } = loaderFor(t, lab, second);
  const { front } = byDate(second).get('08').photos;
  assert.ok(hasFullInDrive(front));
  await loader.full(front);
  const saved = byDate(second).get('08').photos.front;
  assert.ok(saved.blob.size > front.blob.size);
  await run(second.run);
  assert.equal(byDate(second).get('08').photos.front.blob.size, saved.blob.size);
});

test('Keep all photos fetches the rest, now and after every sync', async t => {
  const lab = await two(t), { second } = lab;
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => values.get(key) ?? null } });
  t.after(() => { delete globalThis.localStorage; });
  const { loader } = loaderFor(t, lab, second);
  loader.refresh();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(loader.missing(), 3);
  values.set('hair-stills-keep-photos-fictional', 'all');
  loader.refresh();
  for (let i = 0; i < 200 && loader.missing(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(loader.missing(), 0);
});

test('a backup made after fetching holds every real photo', async t => {
  const lab = await two(t), { second } = lab;
  const { loader } = loaderFor(t, lab, second);
  assert.equal(await loader.ensure(null), 0);
  const { journal } = await inspectBackup(await second.vault.backup(), password);
  assert.ok([...pictures(journal)].every(({ photo }) => !isAbsent(photo)));
});

test('an encrypted full copy in Drive is refused while photos are only in Drive', async t => {
  const lab = await two(t), { second } = lab;
  const state = await second.persistence.read();
  await second.persistence.write(state, { ...state, readable: false, head: null, revision: null });
  for (const id of lab.cloud.files.keys()) lab.cloud.files.delete(id);
  await assert.rejects(second.run(), { code: 'PHOTOS_IN_DRIVE' });
  assert.equal(lab.cloud.files.size, 0);
});

test('one device leaves a photo deleted and the others do not ask', async t => {
  const lab = await two(t), { second, first } = lab;
  await run(second.run, lab.sync);
  const { front } = byDate(first).get('08').photos;
  lab.photos.files.delete(front.remote.fileId);
  await run(lab.sync);
  await run(second.run);
  assert.equal((await second.persistence.read()).gone.length, 1, 'the other device asked before the answer');
  const state = await first.persistence.read();
  await first.persistence.write(state, { ...state, gone: [], left: state.gone, republish: true });
  await run(lab.sync, second.run);
  const other = await second.persistence.read();
  assert.deepEqual(other.gone, []);
  assert.deepEqual(other.left, [photoIdentity(front)]);
  // The answer survives an edit from the device that only heard of it.
  await second.store.update(next => { next.sessions[0].notes = 'Later'; });
  await run(second.run, lab.sync);
  const third = await lab.join([]);
  await run(third.run);
  assert.ok(!(await third.persistence.read()).gone?.length);
});

// Devices that miss a full photo, or both forms of one, after files were lost.
const drop = (lab, photo) => lab.photos.files.delete(photo.remote.fileId);
const answer = async (item, choice) => {
  const state = await item.persistence.read();
  assert.ok(state.gone.length, 'no question');
  await item.persistence.write(state, { ...state, gone: [], [choice]: [...(state[choice] ?? []), ...state.gone] });
};
const note = (item, day, notes) => item.store.update(next => { next.sessions.find(row => row.date.endsWith(day)).notes = notes; });

test('a check-in with a photo and its smaller version opens on other devices', async t => {
  const lab = await two(t), { second, first } = lab;
  await run(second.run, lab.sync);
  const { front } = byDate(first).get('01').photos;
  drop(lab, front);
  await run(lab.sync);
  await answer(first, 'restore');
  await run(lab.sync);
  await run(second.run);
  // Another version of the journal can list both forms in one check-in.
  await first.store.update(next => {
    const row = next.sessions.find(item => item.date.endsWith('01'));
    row.history = [{ view: 'front', date: row.date, condition: row.condition, photo: { ...front, remote: { ...front.remote } } }];
  });
  await run(lab.sync, second.run);
  const third = await lab.join([], latestPhotos);
  for (const item of [second, third]) {
    const row = byDate(item).get('01');
    assert.equal(row.history.length, 1);
    assert.notEqual(row.history[0].photo.id, row.photos.front.id);
  }
  // Both files are lost now, which must not stop anything either.
  for (const { id } of files(lab.photos)) lab.photos.files.delete(id);
  await run(third.run);
  assert.equal(third.store.get().sessions.length, 8);
});

test('a device keeps showing its photo when another one saved a smaller version', async t => {
  const lab = await linkedFixture(t, { more: 6 });
  await lab.enable();
  await run(lab.sync);
  const { first } = lab, second = await lab.join();
  await run(second.run);
  drop(lab, byDate(first).get('01').photos.front);
  await run(lab.sync);
  await answer(first, 'restore');
  await run(lab.sync);
  await run(second.run);
  assert.deepEqual(absent(second), []);
  assert.equal(isMissing(byDate(second).get('01').photos.front), false);
});

test('a missing photo is no change that holds up a new password', async t => {
  const lab = await two(t), { second } = lab;
  await run(second.run, lab.sync);
  drop(lab, byDate(second).get('01').photos.front);
  await run(second.run);
  assert.equal(isMissing(byDate(second).get('01').photos.front), true);
  await changeJournalPassword({ vault: second.vault, persistence: second.persistence, drive: { connection: owner }, connect: () => lab.api,
    signal: new AbortController().signal, check() {}, expected: await second.persistence.read(),
    options: { currentPassword: password, newPassword: 'Another fictional passphrase 42' } });
  assert.deepEqual(absent(second), ['02', '03']);
});

test('a photo that this device deleted stays deleted without the common version', async t => {
  const lab = await two(t), { second, first } = lab;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '0' } });
  t.after(() => { delete globalThis.localStorage; });
  await first.store.update(next => {
    const row = session('12', 'Full photo'); row.photos.front.blob = new Blob(['full '.repeat(900)], { type: 'image/jpeg' });
    next.sessions.push(row);
  });
  await run(lab.sync, second.run);
  await first.store.update(next => { next.sessions = next.sessions.filter(row => !row.date.endsWith('12')); });
  const { head } = await first.persistence.read();
  await note(second, '05', 'Edited');
  await run(second.run);
  lab.cloud.files.delete(head);
  await run(lab.sync, second.run);
  assert.equal(first.store.get().sessions.length, 8);
  assert.equal(second.store.get().sessions.length, 8);
});

test('photos that were not found are asked for again', async t => {
  const lab = await two(t), { second } = lab;
  const { loader } = loaderFor(t, lab, second);
  const lost = files(lab.photos);
  for (const file of lost) file.trashed = true;
  assert.equal(await loader.ensure(null), 3);
  for (const file of lost) file.trashed = false;
  assert.equal(await loader.ensure(null), 0);
});

test('a picture that waited for a sync does not change an open check-in', async t => {
  const lab = await two(t), { second } = lab;
  let release, asked;
  const wait = new Promise(resolve => { release = resolve; }), reached = new Promise(resolve => { asked = resolve; });
  const { loader } = loaderFor(t, lab, second, { commit: async (changes, allowed) => {
    asked();
    await wait;
    return savePictures({ vault: second.vault, store: second.store, persistence: second.persistence, changes, signal: new AbortController().signal, allowed });
  } });
  await loader.bytes(byDate(second).get('01').photos.front);
  const saving = loader.save();
  await reached;
  loader.hold(true);
  release();
  await saving;
  assert.deepEqual(absent(second), ['01', '02', '03']);
  loader.hold(false);
  await loader.save();
  assert.deepEqual(absent(second), ['02', '03']);
});

test('a repair never turns a photo and its smaller version into the same photo', async () => {
  const id = crypto.randomUUID(), row = session('04', 'Both forms');
  const link = (sourceId, fileId) => ({ fileId, sha256: 'a'.repeat(64), sourceId, preview: true });
  row.photos.front = { id: crypto.randomUUID(), blob: jpeg(), remote: link(id, 'full-file') };
  row.history = [{ view: 'front', date: row.date, condition: row.condition,
    photo: { id: crypto.randomUUID(), blob: jpeg(), remote: link(smallerId(id), 'smaller-file') } }];
  const journal = { ...emptyJournal(), sessions: [row] };
  const names = next => [...pictures(next)].map(({ photo }) => photoIdentity(photo));
  // The full photo is back in Drive. The smaller version keeps its own file.
  const entry = (photoId, fileId) => ({ photoId, fileId, sha256: 'a'.repeat(64), size: 4, edge: 1024, sessionId: row.id, created: row.created, viewId: 'front' });
  const repairs = [];
  await linkPhotos(journal, { list: async () => [entry(id, 'full-file'), entry(smallerId(id), 'smaller-file')] },
    { signal: new AbortController().signal, measure: async () => 1024, repairs });
  assert.deepEqual(repairs, []);
  // The full photo is lost. What is left of it is a photo of its own.
  const next = await repairLinks(journal, [{ kind: 'smaller', photo: row.photos.front }], {});
  assert.equal(new Set(names(next)).size, 2);
});
