import assert from 'node:assert/strict';
import test from 'node:test';
import { createJournalSync } from '../src/journal-sync.mjs';
import { journalGraph } from '../src/journal-sync-engine.mjs';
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
const kinds = async item => ((await item.persistence.read()).notices ?? []).map(entry => entry.kind);

async function pair(t) {
  const { cloud, first } = await setup(session('01', 'one'), session('02', 'two'));
  const second = await join(cloud, first.vault.journalId);
  await settle(second, first);
  t.after(() => { first.vault.close(); second.vault.close(); });
  return { cloud, first, second };
}

test('a deleted folder is replaced and both devices meet in the new one', async t => {
  const { cloud, first, second } = await pair(t);
  await add(second, '03', 'three');
  cloud.removeFolder('publisher');
  assert.equal(cloud.files.size + cloud.folders.size, 0);
  await settle(first, second);
  assert.deepEqual([...cloud.folders.values()].map(item => item.name).sort(), ['HairStills', 'Journals', 'OpenDoers']);
  for (const item of [first, second]) {
    assert.deepEqual(notes(item), ['one', 'three', 'two']);
    assert.equal((await item.persistence.read()).publisherId, folder(cloud, 'OpenDoers').id);
  }
  // Only the device that made the new folder says so.
  assert.deepEqual([await kinds(first), await kinds(second)], [['folder'], []]);
  const third = await join(cloud, first.vault.journalId);
  assert.deepEqual(notes(third), ['one', 'three', 'two']);
  third.vault.close();
});

test('without check-ins a deleted folder becomes a new empty one', async () => {
  const { cloud, first } = await setup();
  await first.sync();
  cloud.removeFolder('publisher');
  await settle(first);
  assert.ok(folder(cloud, 'Journals'));
  assert.equal(cloud.notes.length, 0);
  first.vault.close();
});

test('a folder in Trash waits for the person and nothing is uploaded meanwhile', async t => {
  for (const name of ['OpenDoers', 'HairStills', 'Journals']) {
    const { cloud, first } = await pair(t);
    await add(first, '03', 'three');
    folder(cloud, name).trashed = true;
    const before = [cloud.puts.length, cloud.folders.size];
    await assert.rejects(first.sync(), error => error.code === 'FOLDER_TRASHED' && error.folder.name === name);
    assert.deepEqual([cloud.puts.length, cloud.folders.size], before);
    const engine = createJournalSync({ ...first, drive: { connection: owner }, connect: cloud.api });
    t.after(() => engine.close());
    await engine.run();
    assert.equal(engine.read().result.kind, 'trashed');
    cloud.refuseRestore(true);
    await engine.putBack();
    assert.match(engine.read().result.text, /choose Trash, select it and choose Restore/);
    assert.deepEqual([cloud.puts.length, cloud.folders.size], before);
    cloud.refuseRestore(false);
    await engine.putBack();
    assert.equal(engine.read().result.kind, 'synced');
    assert.equal(cloud.folders.size, before[1]);
    assert.equal(cloud.puts.length, before[0] + 1);
    engine.close();
  }
});

test('a renamed, shared or moved folder is named and never copied', async t => {
  const cases = [
    ['OpenDoers', { name: 'Old' }, /OpenDoers in Google Drive has another name now/],
    ['OpenDoers', { shared: true }, /OpenDoers in Google Drive is shared/],
    ['OpenDoers', { parents: ['elsewhere'] }, /OpenDoers was moved/],
    ['HairStills', { name: 'Old' }, /HairStills in Google Drive has another name now/],
    ['HairStills', { parents: ['elsewhere'] }, /HairStills was moved/],
    ['Journals', { parents: ['elsewhere'] }, /Journals was moved/],
  ];
  for (const [name, change, message] of cases) {
    const { cloud, first } = await pair(t);
    const item = folder(cloud, name), original = { ...item };
    Object.assign(item, change);
    await assert.rejects(first.sync(), error => error.code === 'JOURNAL_FOLDER' && message.test(error.message) &&
      /safe on this device/.test(error.message));
    assert.equal(cloud.folders.size, 3);
    Object.assign(item, original);
    assert.equal((await first.sync()).kind, 'synced');
  }
});

test('removed access changes nothing until the person signs in again', async t => {
  const { cloud, first } = await pair(t);
  const { size } = cloud.folders;
  cloud.expire();
  await assert.rejects(first.sync(), { code: 'AUTH_REQUIRED' });
  assert.equal(cloud.folders.size, size);
  assert.deepEqual(await kinds(first), []);
});

for (const gone of ['kept', 'deleted for good']) {
  test('another device never undoes a deliberate deletion when the folder is ' + gone, async t => {
    const { cloud, first, second } = await pair(t);
    await settle(first, second);
    await add(second, '03', 'new on the second device');
    await edit(first, next => { next.sessions = []; });
    await settle(first);
    assert.equal(cloud.notes.length, 1);
    if (gone !== 'kept') cloud.removeFolder('publisher');
    await settle(second);
    assert.deepEqual(notes(second), ['new on the second device']);
    assert.equal(cloud.notes.length, 1);
    await settle(first, second);
    assert.deepEqual(notes(first), ['new on the second device']);
    if (gone !== 'kept') assert.ok((await kinds(second)).includes('deleted'));
  });
}

test('two devices that replace a deleted folder at the same moment still find each other', async t => {
  const { cloud, first, second } = await pair(t);
  cloud.removeFolder('publisher');
  await settle(first);
  // The other device had already made its own folder.
  const made = folder(cloud, 'OpenDoers');
  cloud.folders.set('rival', { ...made, id: 'rival' });
  const saved = await second.persistence.read();
  await second.persistence.write(saved, { ...saved, publisherId: 'rival' });
  await add(second, '03', 'three');
  await settle(second, first);
  await add(first, '04', 'four');
  await settle(first, second);
  for (const item of [first, second]) assert.deepEqual(notes(item), ['four', 'one', 'three', 'two']);
});

for (const name of ['OpenDoers', 'HairStills', 'Journals']) {
  test('a new copy from this device leaves ' + name + ' in Trash and other devices follow', async t => {
    const { cloud, first, second } = await pair(t);
    await add(second, '03', 'three');
    const old = folder(cloud, name);
    old.trashed = true;
    const engine = createJournalSync({ ...first, drive: { connection: owner }, connect: cloud.api });
    t.after(() => engine.close());
    await engine.run();
    assert.equal(engine.read().result.kind, 'trashed');
    await engine.newCopy();
    assert.equal(engine.read().result.kind, 'synced');
    assert.deepEqual(engine.read().notices.map(item => item.kind), ['folder']);
    assert.equal(old.trashed, true);
    // The rest of the folders and the old versions stay as they were.
    assert.equal([...cloud.folders.values()].filter(item => item.name === name && !item.trashed).length, 1);
    engine.close();
    await settle(second);
    await settle(first, second);
    for (const item of [first, second]) assert.deepEqual(notes(item), ['one', 'three', 'two']);
    assert.equal([...cloud.folders.values()].filter(item => item.name === name && !item.trashed).length, 1);
    const third = await join(cloud, first.vault.journalId);
    assert.deepEqual(notes(third), ['one', 'three', 'two']);
    third.vault.close();
  });
}

for (const name of ['OpenDoers', 'HairStills', 'Journals']) {
  test('restoring the old ' + name + ' by hand after a new copy loses nothing', async t => {
    const { cloud, first, second } = await pair(t);
    const old = folder(cloud, name);
    old.trashed = true;
    const engine = createJournalSync({ ...first, drive: { connection: owner }, connect: cloud.api });
    t.after(() => engine.close());
    await engine.run();
    await engine.newCopy();
    engine.close();
    await add(first, '03', 'after the new copy');
    await settle(first);
    old.trashed = false;
    await settle(second);
    await settle(first, second);
    for (const item of [first, second]) assert.deepEqual(notes(item), ['after the new copy', 'one', 'two']);
    const third = await join(cloud, first.vault.journalId);
    assert.deepEqual(notes(third), ['after the new copy', 'one', 'two']);
    third.vault.close();
  });
}
