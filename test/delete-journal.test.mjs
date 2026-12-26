import assert from 'node:assert/strict';
import test from 'node:test';
import { vaultDatabase } from '../src/accounts.mjs';
import { eraseLocal, finishErase } from '../src/erase-local.mjs';
import { dropLeftover, keepLeftover, leftovers } from '../src/drive-leftover.mjs';
import { deletedText } from '../src/delete-journal.mjs';
import { pictureChoice } from '../src/delete-pictures.mjs';
import { createJournalSync } from '../src/journal-sync.mjs';
import { checkpoint, initialCheckpoint } from '../src/journal-sync-state.mjs';
import { revokeGoogle } from '../src/google.mjs';
import { emptyJournal } from '../src/shared.mjs';
import { linkedJournals, rememberProfile } from '../src/profiles.mjs';
import { create, exists, originalId, originalRevision, unlock } from '../src/vault.mjs';
import { discoverVersions } from '../src/drive-merge.mjs';
import { jpeg, linkedFixture, memoryDatabase, owner, password } from './fixtures/journal-drive.mjs';

function browser(t) {
  const before = ['localStorage', 'indexedDB'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const values = new Map();
  const storage = new Proxy({ getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); } },
    { ownKeys: () => [...values.keys()], getOwnPropertyDescriptor: (target, key) => ({ value: values.get(key), enumerable: true, configurable: true }) });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  Object.defineProperty(globalThis, 'indexedDB', { value: memoryDatabase(), configurable: true });
  t.after(() => { for (const [name, value] of before) value ? Object.defineProperty(globalThis, name, value) : delete globalThis[name]; });
  return values;
}

test('a browser remembers what is left in Drive without an email, a note or a key', t => {
  const values = browser(t);
  const item = { journalId: 'a'.repeat(32), accountId: 'fictional', at: 1, photos: ['photo session'] };
  assert.equal(keepLeftover(item), true);
  assert.equal(keepLeftover({ ...item, at: 2 }), true);
  assert.deepEqual(leftovers(), [{ ...item, at: 2 }]);
  dropLeftover(item.journalId);
  assert.equal(values.size, 0);
  values.set('hair-stills-drive-leftover', '{broken');
  assert.deepEqual(leftovers(), []);
});

test('a journal goes with its key and settings, a newer one from another tab stops it', async t => {
  const values = browser(t);
  const vault = await create(password, emptyJournal(), {});
  const { journalId } = vault, storageId = vault.storageId ?? journalId, revision = vault.revision;
  await checkpoint(storageId).write(null, initialCheckpoint('fictional'));
  await checkpoint('other').write(null, initialCheckpoint('fictional'));
  values.set('hair-stills-local-edge-' + storageId, '1280');
  values.set('hair-stills-local-edge-other', '1280');
  vault.close?.();
  await assert.rejects(eraseLocal({ storageId, revision: 'an earlier one', options: {} }), { code: 'CONFLICT' });
  assert.equal(await exists({}), true);
  assert.equal(values.has('hair-stills-erasing'), false);
  (await unlock(password, {})).close?.();
  assert.equal(await eraseLocal({ storageId, revision, options: {} }), true);
  assert.equal(await exists({}), false);
  assert.equal(await checkpoint(storageId).read(), null);
  assert.ok(await checkpoint('other').read());
  assert.equal(values.has('hair-stills-local-edge-' + storageId), false);
  assert.equal(values.get('hair-stills-local-edge-other'), '1280');
});

test('an interruption before the journal itself went deletes nothing at the next start', async t => {
  const values = browser(t);
  const vault = await create(password, emptyJournal(), {});
  values.set('hair-stills-erasing', JSON.stringify([{ storageId: vault.journalId }]));
  assert.equal(await finishErase(), true);
  assert.equal(await exists({}), true);
  assert.equal(values.has('hair-stills-erasing'), false);
});

const pair = async t => {
  const fixture = await linkedFixture(t);
  await fixture.enable();
  await fixture.sync();
  await fixture.sync();
  const drive = { connection: owner };
  const engine = (device, connection = drive) => {
    const made = createJournalSync({ ...device, drive: connection, connect: () => fixture.api, measure: fixture.measure, encode: async () => jpeg() });
    t.after(() => made.close());
    return made;
  };
  return { ...fixture, drive, engine };
};

test('deleting in Drive stops this device too, and it can be kept and saved there again', async t => {
  const { first, api, photos, engine } = await pair(t);
  const sync = engine(first);
  await sync.run();
  const done = await sync.eraseDrive();
  assert.deepEqual([done.photos, done.refusedPhotos, done.refusedVersions], [2, 0, 0]);
  assert.equal(sync.read().erasing, true);
  await sync.run();
  assert.equal(sync.read().result.kind, 'erasing');
  // As on another device, which only sees the note.
  const saved = await first.persistence.read();
  await first.persistence.write(saved, { ...saved, erasing: null });
  await sync.run();
  assert.equal(sync.read().result.kind, 'erased');
  assert.equal((await discoverVersions(api, new AbortController().signal)).files.length, 0);
  assert.deepEqual(await sync.keepHere(), { left: 0 });
  assert.deepEqual([sync.read().apart, sync.read().enabled], [true, false]);
  assert.ok(first.store.get().sessions.every(item => Object.values(item.photos).every(photo => photo.blob.size)));
  await sync.configure(true);
  for (let i = 0; i < 4; i++) await sync.run();
  assert.deepEqual([sync.read().result.kind, sync.read().erased], ['synced', null]);
  assert.deepEqual(await api.listErased(first.vault.journalId), []);
  const live = [...photos.files.values()].filter(file => file.mimeType === 'image/jpeg' && !file.trashed);
  assert.equal(new Set(live.map(file => file.appProperties.photoId)).size, 2);
});

test('keeping the journal after an interruption takes the note back and moves nothing more', async t => {
  const { first, api, photos, engine } = await pair(t);
  const sync = engine(first);
  await sync.run();
  const live = () => [...photos.files.values()].filter(file => file.mimeType === 'image/jpeg' && !file.trashed).length;
  const { trashFile } = api;
  let count = 0;
  api.trashFile = (...args) => { if (count++) throw Error('connection lost'); return trashFile(...args); };
  await assert.rejects(sync.eraseDrive());
  api.trashFile = trashFile;
  await sync.stopErasing();
  assert.equal(sync.read().returning, true);
  for (let i = 0; i < 4; i++) await sync.run();
  assert.deepEqual([sync.read().result.kind, sync.read().returning, sync.read().erased], ['synced', false, null]);
  assert.deepEqual(await api.listErased(first.vault.journalId), []);
  assert.equal(live(), 2);
  assert.equal((await discoverVersions(api, new AbortController().signal)).files.length > 0, true);
});

test('another tab that keeps the journal stops the deletion', async t => {
  const { first, api, engine } = await pair(t);
  const sync = engine(first);
  await sync.run();
  const { trashFile } = api;
  let kept = false;
  api.trashFile = async (...args) => {
    const saved = await first.persistence.read();
    if (!kept && (kept = true)) await first.persistence.write(saved, { ...saved, erasing: null, returning: true });
    return trashFile(...args);
  };
  await assert.rejects(sync.eraseDrive(), { code: 'STOPPED' });
});

test('a paused journal knows that its newest changes are only here, and encrypted photos get no promise', async t => {
  const { first, engine } = await pair(t);
  const sync = engine(first);
  await sync.run();
  await sync.configure(false);
  await first.store.update(next => { next.sessions[0].notes = 'After the pause'; });
  assert.deepEqual([sync.read().unsaved, sync.read().unsynced], [false, true]);
  const ctx = readable => ({ get: () => first.store.get(), sync: { read: () => ({ saved: true, enabled: true, readable }) } });
  assert.equal(pictureChoice(ctx(false), next => { next.sessions = []; }), null);
});

test('an expired sign-in keeps the deletion open and says to connect again', async t => {
  const { first, api, drive, engine } = await pair(t);
  const sync = engine(first);
  await sync.run();
  api.noteErased = async () => { throw Object.assign(Error('expired'), { reconnect: true, code: 'AUTH_REQUIRED' }); };
  await assert.rejects(sync.eraseDrive(), { code: 'CONNECT' });
  assert.equal(drive.connection, null);
  assert.equal(sync.read().erasing, true);
  assert.equal(first.store.get().sessions.length, 2);
});

test('the question counts only photos that no other check-in uses, and only once something is in Drive', async t => {
  const { first } = await linkedFixture(t);
  const ctx = (saved, more = {}) => ({ get: () => first.store.get(), sync: { read: () => ({ saved, enabled: true, readable: true, ...more }) } });
  const all = next => { next.sessions = []; };
  assert.equal(pictureChoice(ctx(false), all), null);
  assert.equal(pictureChoice(ctx(true, { erased: { at: 1 } }), all), null);
});

test('the result names what stays in Drive', () => {
  assert.match(deletedText('drive', { others: 2 }).join(' '), /up to 30 days.*folders OpenDoers \/ Hair Stills stay.*2 photos there/s);
  assert.match(deletedText('later').join(' '), /still in Google Drive.*same Google account/s);
  assert.match(deletedText('later', null, { partly: true }).join(' '), /Some of it can still be in Google Drive/);
  assert.doesNotMatch(deletedText('here').join(' '), /Google Drive/);
});

test('an account takes only its own journals in this browser, not a kept copy or another account', async t => {
  browser(t);
  const slots = ['a', 'b', 'c', 'd'].map(letter => ({ slot: letter.repeat(64) })), made = [];
  const links = [{}, {}, { accountId: 'someone-else' }, { apart: true }];
  for (const [i, options] of slots.entries()) {
    const vault = await create(password, emptyJournal(), options);
    rememberProfile(options);
    // The simulated database has no name, so the storage ID is spelled out here.
    await checkpoint(vaultDatabase(options) + ':' + vault.journalId).write(null, { ...initialCheckpoint('fictional', 'head', i === 1 ? 'older' : vault.revision), ...links[i] });
    made.push({ journalId: vault.journalId, revision: vault.revision });
    vault.close();
  }
  const local = await create(password, emptyJournal(), {});
  local.close();
  const find = current => linkedJournals(current, 'fictional', { exists, originalId, originalRevision, checkpoint });
  assert.deepEqual((await find({})).map(item => [item.id, item.revision, item.unsaved]),
    [[made[0].journalId, made[0].revision, false], [made[1].journalId, made[1].revision, true]]);
  const [other, ...rest] = await find(slots[0]);
  assert.deepEqual([other.id, rest.length], [made[1].journalId, 0]);
  assert.equal(await eraseLocal(other), true);
  assert.deepEqual(await Promise.all(slots.map(options => exists(options))), [true, false, true, true]);
});

test('ending access counts only when Google confirmed it, and another site asks nothing', async () => {
  const client = '1-fictional.apps.googleusercontent.com', signal = new AbortController().signal;
  const win = { location: { origin: 'https://hairstills.weopendoers.org' } }, bodies = [];
  const answer = response => async (url, options) => { bodies.push(JSON.parse(options.body)); return response; };
  assert.equal(await revokeGoogle(client, 'fictional', signal, win, answer(Response.json({ revoked: true }))), true);
  assert.deepEqual(bodies, [{ client, revoke: 'fictional' }]);
  assert.equal(await revokeGoogle(client, 'fictional', signal, win, answer(new Response(null, { status: 503 }))), false);
  assert.equal(await revokeGoogle(client, 'fictional', signal, win, async () => { throw Error('offline'); }), false);
  assert.equal(await revokeGoogle(client, 'fictional', signal, { location: { origin: 'https://other.invalid' } }, answer(Response.json({ revoked: true }))), false);
  assert.equal(bodies.length, 2);
});

test('a new sign-in is checked first, even if only a later renewed connection gets that far', async t => {
  const { first, api, cloud, measure } = await pair(t);
  let online = false;
  const hidden = { ...api, fileSeen: async () => false, journalFiles: async () => ({ versions: [], notes: [] }),
    listErased: async () => { if (!online) throw Error('offline'); return []; } };
  const sync = createJournalSync({ ...first, drive: { connection: null }, connect: () => hidden, measure, encode: async () => jpeg() });
  t.after(() => sync.close());
  const puts = cloud.puts.length;
  await sync.connected({ ...owner });
  await sync.run();
  assert.equal(sync.read().result.kind, 'error');
  online = true;
  await sync.connected({ ...owner }, () => true);
  await sync.run();
  assert.equal(sync.read().result.kind, 'erased');
  assert.match(sync.read().statusText, /no longer shows this journal/);
  assert.equal(cloud.puts.length, puts);
});
