import assert from 'node:assert/strict';
import test from 'node:test';
import { journalGraph } from '../src/journal-sync-engine.mjs';
import { accountJournals, eraseAccount, eraseInDrive, photoKeys } from '../src/drive-erase.mjs';
import { removeHistoryPhoto, removeSession } from '../src/shared.mjs';
import { linkedFixture, session, signal } from './fixtures/journal-drive.mjs';

const big = text => new Blob([text.repeat(900)], { type: 'image/jpeg' });
async function settle(...works) {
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
async function lab(t, options) {
  const fixture = await linkedFixture(t, options);
  await fixture.enable();
  await settle(fixture.sync);
  const jpegs = () => [...fixture.photos.files.values()].filter(file => file.mimeType === 'image/jpeg');
  return { ...fixture, live: () => jpegs().filter(file => !file.trashed), trashed: () => jpegs().filter(file => file.trashed) };
}
const rows = item => item.store.get().sessions;
const remove = (item, index) => item.store.update(next => removeSession(next, next.sessions[index].id));
const state = item => item.persistence.read();

test('deleting a check-in moves its pictures to Drive Trash after the new version is saved', async t => {
  const { first, sync, live, trashed, cloud } = await lab(t);
  const [gone, stays] = rows(first).map(row => row.id);
  await remove(first, 0);
  const before = cloud.puts.length;
  await settle(sync);
  assert.ok(cloud.puts.length > before);
  assert.deepEqual(trashed().map(file => file.appProperties.sessionId), [gone]);
  assert.deepEqual(live().map(file => file.appProperties.sessionId), [stays]);
  assert.deepEqual((await state(first)).trash, []);
});

test('the pictures stay when the person says so, and a later deletion is not affected', async t => {
  const { first, sync, live } = await lab(t);
  const saved = await state(first);
  await first.persistence.write(saved, { ...saved, spared: [...photoKeys({ sessions: [rows(first)[0]] })].map(key => key.split(' ')[0]) });
  await remove(first, 0);
  await settle(sync);
  assert.equal(live().length, 2);
  await remove(first, 0);
  await settle(sync);
  assert.equal(live().length, 1);
});

test('a deleted check-in that comes back gets its pictures out of Trash without a question', async t => {
  const { first, sync, live, trashed } = await lab(t);
  const [row] = rows(first);
  await remove(first, 0);
  await settle(sync);
  assert.deepEqual([live().length, trashed().length], [1, 1]);
  assert.equal((await state(first)).cleared.length, 1);
  await first.store.update(next => { next.sessions.push(row); });
  await settle(sync);
  assert.deepEqual([live().length, trashed().length], [2, 0]);
  const { cleared, gone = [] } = await state(first);
  assert.deepEqual([cleared, gone], [[], []]);
});

test('a failed move stays open and is finished by the next sync, and a lost upload moves nothing', async t => {
  const { first, sync, api, live, cloud } = await lab(t);
  await remove(first, 0);
  cloud.interrupt();
  await assert.rejects(sync());
  assert.equal(live().length, 2);
  cloud.recover();
  const { trashFile } = api;
  api.trashFile = async () => { throw Error('offline'); };
  await assert.rejects(async () => { for (let i = 0; i < 6; i++) await sync(); }, /offline/);
  assert.equal(live().length, 2);
  assert.equal((await state(first)).trash.length, 1);
  api.trashFile = trashFile;
  await settle(sync);
  assert.equal(live().length, 1);
});

test('a picture that Google refuses to move is named once', async t => {
  const { first, sync, live, photos } = await lab(t);
  photos.state.refuseTrash.add(live().find(file => file.appProperties.sessionId === rows(first)[0].id).id);
  await remove(first, 0);
  await settle(sync);
  const { trash, notices } = await state(first);
  assert.deepEqual(trash, []);
  assert.equal(notices.find(item => item.kind === 'refused').photos.length, 1);
});

test('an earlier photo goes only when no check-in uses it any more', async t => {
  const { first, sync, live, trashed } = await lab(t);
  await first.store.update(next => {
    const [row] = next.sessions;
    row.history = [{ view: 'front', date: row.date, condition: row.condition, photo: row.photos.front }];
    row.photos.front = { id: crypto.randomUUID(), blob: big('retake ') };
  });
  await settle(sync);
  assert.equal(live().length, 3);
  assert.equal(trashed().length, 0);
  await first.store.update(next => { removeHistoryPhoto(next, next.sessions[0].id, next.sessions[0].history[0].photo.id); });
  await settle(sync);
  assert.equal(live().length, 2);
  assert.equal(trashed().length, 1);
});

test('files that this journal does not know stay: same name, another check-in, no mark', async t => {
  const { first, sync, live, photos } = await lab(t);
  const own = live().find(file => file.appProperties.sessionId === rows(first)[0].id);
  photos.files.set('same-name', { ...own, id: 'same-name', appProperties: {} });
  photos.files.set('other-journal', { ...own, id: 'other-journal', appProperties: { ...own.appProperties, photoId: crypto.randomUUID(), sessionId: crypto.randomUUID() } });
  photos.files.set('not-mine', { ...own, id: 'not-mine', ownedByMe: false });
  await remove(first, 0);
  await settle(sync);
  assert.equal(photos.files.get(own.id).trashed, true);
  for (const id of ['same-name', 'other-journal', 'not-mine']) assert.equal(photos.files.get(id).trashed, false);
});

test('a picture someone replaced in Drive is theirs and stays', async t => {
  const { first, sync, photos, live } = await lab(t);
  const own = live().find(file => file.appProperties.sessionId === rows(first)[1].id);
  Object.assign(photos.files.get(own.id), { sha256Checksum: 'a'.repeat(64), size: '77' });
  await settle(sync);
  assert.equal(photos.files.get(own.id).trashed, false);
});

test('a device with other changes follows the deletion without a question and sends nothing back', async t => {
  const { first, sync, join, live, trashed } = await lab(t, { more: 2 });
  const second = await join([]);
  await settle(second.run, sync);
  for (let i = 0; i < 3; i++) await remove(first, 0);
  await settle(sync);
  assert.equal(live().length, 1);
  await second.store.update(next => { next.sessions.find(row => row.id === rows(first)[0].id).notes = 'Written on the other device'; });
  await settle(second.run, sync);
  assert.equal(rows(second).length, 1);
  assert.equal(rows(first)[0].notes, 'Written on the other device');
  assert.equal(live().length, 1);
  assert.equal(trashed().length, 3);
  for (const item of [first, second]) assert.ok(!(await state(item)).gone?.length);
});

// The whole journal.
const erase = ({ api, first }, options = {}) => eraseInDrive({ api, journalId: first.vault.journalId, keys: photoKeys(first.store.get()),
  guard: async () => signal().throwIfAborted(), openIndex: async record => first.vault.indexRows(await api.downloadJournal(record)), ...options });
const versions = ({ cloud }) => [...cloud.files.values()].filter(file => !file.trashed);

test('everything of the journal goes to Trash behind a note, and nothing else', async t => {
  const fixture = await lab(t), { first, sync, live, photos, cloud } = fixture;
  // Deleted earlier with the pictures left in Drive. Only an older version names them.
  const saved = await state(first);
  await first.persistence.write(saved, { ...saved, spared: [...photoKeys(first.store.get())].map(key => key.split(' ')[0]) });
  await remove(first, 0);
  await settle(sync);
  photos.files.set('other-journal', { ...live()[0], id: 'other-journal', appProperties: { ...live()[0].appProperties, photoId: crypto.randomUUID(), sessionId: crypto.randomUUID() } });
  const done = await erase(fixture);
  assert.deepEqual(live().map(file => file.id), ['other-journal']);
  assert.equal(versions(fixture).length, 0);
  assert.deepEqual([done.photos, done.others, done.refusedPhotos, done.refusedVersions], [2, 1, 0, 0]);
  assert.ok([...cloud.folders.values()].every(folder => !folder.trashed));
  assert.ok([...cloud.folders.values()].every(folder => !Object.keys(folder.appProperties).some(key => key.startsWith('latest-'))));
  assert.deepEqual((await cloud.api().listErased(first.vault.journalId)).length, 1);
  // Again, after an interruption or on a second device at the same time.
  const again = await erase(fixture);
  assert.equal(again.photos, 0);
  assert.equal(cloud.notes.filter(note => note.appProperties.whole).length, 1);
});

test('another device writes nothing after the note, even with unsaved changes or a lost folder', async t => {
  const fixture = await lab(t), { join, cloud, live } = fixture;
  const second = await join([]);
  await settle(second.run);
  await second.store.update(next => { next.sessions.push(session('20', 'Not synced yet')); });
  await erase(fixture);
  cloud.removeFolder('publisher');
  const puts = cloud.puts.length;
  assert.equal((await second.run()).kind, 'erased');
  assert.equal((await second.run()).kind, 'erased');
  assert.equal(cloud.puts.length, puts);
  assert.equal(cloud.folders.size, 0);
  assert.equal(live().length, 0);
  assert.equal(rows(second).length, 3);
  // The note counts in Trash too.
  cloud.notes[0].trashed = true;
  assert.equal((await second.run()).kind, 'erased');
  // Kept there and saved again by an explicit choice.
  await cloud.api().forgetErased(second.vault.journalId);
  cloud.folders.set('publisher', { id: 'publisher', name: 'OpenDoers', parents: ['fixture-my-drive'], mimeType: 'application/vnd.google-apps.folder',
    appProperties: { 'hair-stills': 'publisher-folder-v1' }, ownedByMe: true, shared: false, trashed: false });
  await settle(second.run);
  assert.equal(rows(second).length, 3);
  assert.equal((await journalGraph(cloud.api(), second.vault.journalId)).heads.length, 1);
});

test('an interruption leaves the note first and the newest version last, and a second run finishes', async t => {
  const fixture = await lab(t), { api, first, cloud, live } = fixture;
  const { trashFile } = api, head = (await state(first)).head;
  let left = 3;
  api.trashFile = async (...args) => { if (!left--) throw Error('offline'); return trashFile(...args); };
  await assert.rejects(erase(fixture), /offline/);
  assert.equal(cloud.notes.length, 1);
  assert.ok(versions(fixture).some(file => file.id === head));
  api.trashFile = trashFile;
  await erase(fixture);
  assert.equal(live().length + versions(fixture).length, 0);
});

test('files that Google refuses are counted and the rest still goes', async t => {
  const fixture = await lab(t), { photos, cloud, live, first } = fixture;
  photos.state.refuseTrash.add(live()[0].id);
  cloud.refuseTrash.add((await state(first)).head);
  const done = await erase(fixture);
  assert.deepEqual([done.photos, done.refusedPhotos, done.refusedVersions], [1, 1, 1]);
});

test('without a key the known photos and all versions still go', async t => {
  const fixture = await lab(t);
  await erase(fixture, { openIndex: undefined, note: true });
  assert.equal(fixture.live().length + versions(fixture).length, 0);
});

test('deleting the account takes every journal the person was told about, each behind its own note', async t => {
  const fixture = await lab(t), { api, first, cloud, live, photos } = fixture;
  const id = 'c'.repeat(32), { listErased, discoverJournals } = api;
  const sample = versions(fixture)[0], extra = { ...sample, id: 'other-journal-file', appProperties: { ...sample.appProperties, journalId: id } };
  photos.files.set('other-photo', { ...live()[0], id: 'other-photo', appProperties: { ...live()[0].appProperties, photoId: crypto.randomUUID(), sessionId: crypto.randomUUID() } });
  let there = true;
  Object.assign(api, {
    discoverJournals: async () => {
      const found = await discoverJournals();
      return { files: [...found.files, ...there ? [{ journalId: id, created: 5 }] : []], incomplete: found.incomplete };
    },
    journalFiles: async journalId => journalId === id ? { versions: there ? [extra] : [], notes: [] } : cloud.api().journalFiles(journalId),
    trashFile: (trash => async (file, guard) => file.id === extra.id ? (there = false, true) : trash(file, guard))(api.trashFile),
  });
  const run = confirmed => eraseAccount({ api, journalId: first.vault.journalId, keys: [], guard: async () => {}, confirmed });
  await assert.rejects(run([]), { code: 'JOURNALS' });
  assert.equal(cloud.notes.length + live().length, 3);
  assert.deepEqual(await accountJournals(api, first.vault.journalId), { journals: [{ id, at: 5, erased: false }], damaged: 0 });
  const done = await run([id]);
  assert.deepEqual([done.journals, done.photos, done.refusedPhotos, done.refusedVersions], [1, 3, 0, 0]);
  assert.equal(live().length + versions(fixture).length, 0);
  assert.deepEqual((await listErased()).map(({ journalId }) => journalId).sort(), [id, first.vault.journalId].sort());
});

test('after a new sign-in that shows nothing of the journal, a device asks and saves nothing', async t => {
  const fixture = await lab(t), { first, cloud, api, measure } = fixture;
  await first.store.update(next => { next.sessions.push(session('20', 'Not synced yet')); });
  const puts = cloud.puts.length, hidden = { ...api, fileSeen: async () => false, listErased: async () => [], journalFiles: async () => ({ versions: [], notes: [] }) };
  const run = async (api, unchecked) => {
    if (unchecked) await first.persistence.write(await state(first), { ...await state(first), unchecked });
    return first.sync(null, { api, measure });
  };
  assert.equal((await run(hidden, true)).kind, 'erased');
  assert.deepEqual((await state(first)).erased, { at: null, swept: true, unseen: true });
  // It stays a question, also without a new sign-in.
  assert.equal((await run(hidden, false)).kind, 'erased');
  assert.equal(cloud.puts.length, puts);
  assert.equal(rows(first).length, 3);
  // Files that show up again settle it.
  await settle(() => run({ ...api, fileSeen: async () => true }));
  assert.equal((await state(first)).unchecked, false);
  assert.equal((await state(first)).erased, null);
});
