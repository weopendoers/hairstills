import assert from 'node:assert/strict';
import test from 'node:test';
import { describeGraph, journalGraph } from '../src/journal-sync-engine.mjs';
import { create, restore } from '../src/vault.mjs';
import { emptyJournal } from '../src/shared.mjs';
import { device, memoryDatabase, password, session, simulatedDrive } from './fixtures/journal-drive.mjs';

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
