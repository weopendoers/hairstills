import assert from 'node:assert/strict';
import test from 'node:test';
import { createJournalSync } from '../src/journal-sync.mjs';
import { discoverVersions, findLost } from '../src/drive-merge.mjs';
import { journalGraph } from '../src/journal-sync-engine.mjs';
import { syncBadge } from '../src/journal-home.mjs';
import { create, restore } from '../src/vault.mjs';
import { emptyJournal } from '../src/shared.mjs';
import { device, memoryDatabase, owner, password, session, simulatedDrive } from './fixtures/journal-drive.mjs';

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

const folder = (cloud, name) => [...cloud.folders.values()].find(item => item.name === name);
const look = async cloud => { const api = cloud.api(); return findLost(api, await discoverVersions(api)); };
async function history() {
  const { cloud, first } = await setup(session('01', 'one'));
  await first.sync();
  await add(first, '02', 'two');
  await first.sync();
  const head = cloud.files.get((await first.persistence.read()).head);
  return { cloud, first, head };
}

test('a new device learns that a newer version was deleted', async () => {
  const { cloud, first, head } = await history();
  assert.deepEqual(await look(cloud), []);
  cloud.files.delete(head.id);
  const [lost, ...rest] = await look(cloud);
  assert.deepEqual([lost.id, lost.trashed, lost.created, rest.length], [head.id, false, Date.parse(head.createdTime), 0]);
  assert.ok(lost.found.created < lost.created);
  first.vault.close();
});

test('a newer version in Trash can be put back, on its own or with its folder', async () => {
  const { cloud, first, head } = await history();
  head.trashed = true;
  let [lost] = await look(cloud);
  assert.deepEqual([lost.id, lost.trashed], [head.id, true]);
  await cloud.api().putBack(lost.id);
  assert.deepEqual(await look(cloud), []);
  // Everything is in Trash with the top folder, so nothing is in the list.
  cloud.folders.get('publisher').trashed = true;
  assert.equal((await discoverVersions(cloud.api())).files.length, 0);
  [lost] = await look(cloud);
  assert.deepEqual([lost.id, lost.trashed, lost.found], [head.id, true, null]);
  cloud.refuseRestore(true);
  await assert.rejects(cloud.api().putBack(lost.id), { code: 'RESTORE_REFUSED' });
  cloud.refuseRestore(false);
  await cloud.api().putBack(lost.id);
  assert.deepEqual(await look(cloud), []);
  const third = await join(cloud, first.vault.journalId);
  assert.deepEqual(notes(third), ['one', 'two']);
  first.vault.close();
  third.vault.close();
});

test('an old version in Trash is no reason to worry anyone', async () => {
  const { cloud, first, head } = await history();
  for (const file of cloud.files.values()) if (file !== head) file.trashed = true;
  assert.deepEqual(await look(cloud), []);
  first.vault.close();
});

test('an empty journal is never called synced, and a stopped backup says so', async t => {
  const { cloud, first } = await setup();
  const engine = createJournalSync({ ...first, drive: { connection: owner }, connect: cloud.api });
  t.after(() => { engine.close(); first.vault.close(); });
  await engine.run();
  assert.equal(engine.read().statusText, 'Connected to Google Drive. No check-ins yet.');
  assert.equal(syncBadge(engine.read())[0], 'No check-ins yet');
  await add(first, '01', 'one');
  engine.changed();
  await engine.run();
  assert.equal(syncBadge(engine.read())[0], 'Synced');
  // Also while it works, the status says how old the last backup is.
  const seen = [], stop = engine.subscribe(() => seen.push(engine.read()));
  await add(first, '03', 'three');
  engine.changed();
  await engine.run();
  stop?.();
  assert.ok(seen.some(({ result, statusText }) => result.kind === 'busy' && /Last backup: \w+ \d+, \d{4}/.test(statusText)));
  Object.assign(cloud.folders.get('publisher'), { name: 'Old' });
  await engine.run();
  assert.equal(syncBadge(engine.read())[0], 'Sync stopped');
  await add(first, '02', 'two');
  await engine.run();
  const [label, detail] = syncBadge(engine.read());
  assert.equal(label, 'Not backed up');
  assert.match(detail, /safe on this device.* Last backup: \w+ \d+, \d{4}/);
});

test('a journal saved by an earlier app version gets its note without a new upload', async () => {
  const { cloud, first, head } = await history();
  const journals = folder(cloud, 'Journals'), key = 'latest-' + first.vault.journalId;
  assert.ok(journals.appProperties[key].startsWith(head.id + '.'));
  delete journals.appProperties[key];
  const { noted, ...earlier } = await first.persistence.read();
  await first.persistence.write(await first.persistence.read(), { ...earlier, noted: undefined });
  const uploads = cloud.puts.length;
  await first.sync();
  assert.ok(journals.appProperties[key].startsWith(head.id + '.'));
  assert.equal(cloud.puts.length, uploads);
  const requests = cloud.requests.length;
  await first.sync();
  assert.ok(!cloud.requests.slice(requests).some(item => item.method === 'PATCH'));
  first.vault.close();
});
