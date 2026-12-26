import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloud } from '../src/cloud.mjs';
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
  assert.deepEqual([...cloud.folders.values()].map(item => item.name).sort(), ['Hair Stills', 'Journals', 'OpenDoers']);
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

for (const name of ['OpenDoers', 'Hair Stills', 'Journals']) {
  test(name + ' in Trash goes back by itself and nothing is copied', async t => {
    const { cloud, first, second } = await pair(t);
    await add(first, '03', 'three');
    folder(cloud, name).trashed = true;
    const before = [cloud.folders.size, cloud.files.size];
    await settle(first);
    assert.deepEqual(await kinds(first), ['restored']);
    assert.equal(folder(cloud, name).trashed, false);
    assert.deepEqual([cloud.folders.size, cloud.files.size], [before[0], before[1] + 1]);
    await settle(second);
    assert.deepEqual(await kinds(second), []);
    for (const item of [first, second]) assert.deepEqual(notes(item), ['one', 'three', 'two']);
  });

  test('if Drive refuses to put ' + name + ' back, a new one takes its place and other devices follow', async t => {
    const { cloud, first, second } = await pair(t);
    await add(second, '03', 'three');
    const old = folder(cloud, name);
    old.trashed = true;
    cloud.refuseRestore(true);
    await settle(first);
    assert.deepEqual(await kinds(first), ['folder']);
    assert.equal(old.trashed, true);
    assert.equal([...cloud.folders.values()].filter(item => item.name === name && !item.trashed).length, 1);
    await settle(second);
    await settle(first, second);
    for (const item of [first, second]) assert.deepEqual(notes(item), ['one', 'three', 'two']);
    assert.equal([...cloud.folders.values()].filter(item => item.name === name && !item.trashed).length, 1);
    // Taking the old one out of Trash by hand later loses nothing.
    await add(first, '04', 'four');
    await settle(first);
    old.trashed = false;
    await settle(second);
    await settle(first, second);
    for (const item of [first, second]) assert.deepEqual(notes(item), ['four', 'one', 'three', 'two']);
    const third = await join(cloud, first.vault.journalId);
    assert.deepEqual(notes(third), ['four', 'one', 'three', 'two']);
    third.vault.close();
  });
}

test('with a second, empty folder in Trash or beside it, the one with the journal comes back', async t => {
  for (const all of [true, false]) {
    const { cloud, first } = await pair(t);
    const app = folder(cloud, 'Hair Stills');
    cloud.folders.set('empty', { ...app, id: 'empty', createdTime: '1970-01-01T00:00:00.000Z', appProperties: { ...app.appProperties } });
    app.trashed = true;
    cloud.folders.get('empty').trashed = all;
    await add(first, '03', 'three');
    const files = cloud.files.size;
    await settle(first);
    assert.equal(app.trashed, false);
    assert.deepEqual(await kinds(first), ['restored']);
    assert.equal(cloud.files.size, files + 1);
    assert.equal(new Set([...cloud.files.values()].map(file => file.parents[0])).size, 1);
  }
});

test('a journal in the folder of its own from before 0.13 brings no news with every sync', async t => {
  const { cloud, first } = await pair(t);
  cloud.folders.set('old', { ...folder(cloud, 'Journals'), id: 'old', name: 'Hair Stills Journals', parents: ['fixture-my-drive'],
    appProperties: { 'hair-stills': 'journal-folder-v1' } });
  for (const file of cloud.files.values()) file.parents = ['old'];
  cloud.folders.delete(folder(cloud, 'Journals').id);
  await settle(first);
  await settle(first);
  assert.deepEqual(await kinds(first), []);
});

test('a renamed or moved folder stays in use, and a shared one is named', async t => {
  for (const name of ['OpenDoers', 'Hair Stills', 'Journals']) {
    for (const change of [{ name: 'Old' }, { parents: ['elsewhere'] }]) {
      const { cloud, first } = await pair(t);
      Object.assign(folder(cloud, name), change);
      await add(first, '03', 'three');
      const files = cloud.files.size;
      assert.equal((await first.sync()).kind, 'synced');
      assert.deepEqual([cloud.folders.size, cloud.files.size], [3, files + 1]);
      assert.deepEqual(await kinds(first), []);
    }
    const { cloud, first } = await pair(t);
    // Drive shares everything inside a shared folder.
    const names = ['OpenDoers', 'Hair Stills', 'Journals'];
    const inside = names.slice(names.indexOf(name)).map(item => folder(cloud, item));
    for (const item of inside) item.shared = true;
    const before = [cloud.folders.size, cloud.puts.length];
    await add(first, '03', 'three');
    await assert.rejects(first.sync(), error => error.code === 'JOURNAL_FOLDER' && /is shared\. Stop sharing it/.test(error.message) &&
      /safe on this device/.test(error.message));
    assert.deepEqual([cloud.folders.size, cloud.puts.length], before);
    for (const item of inside) item.shared = false;
    assert.equal((await first.sync()).kind, 'synced');
  }
});

// The folder of version 0.21.0 and earlier.
async function earlier(t) {
  const found = await pair(t);
  const app = folder(found.cloud, 'Hair Stills');
  app.name = 'HairStills';
  return { ...found, app };
}

test('the earlier folder gets its new name once, with the same files in place', async t => {
  const { cloud, first, second, app } = await earlier(t);
  const before = structuredClone([...cloud.files.values()].map(({ id, parents }) => ({ id, parents })));
  await settle(first, second);
  assert.equal(app.name, 'Hair Stills');
  assert.deepEqual(cloud.renames, [app.id]);
  assert.equal(cloud.folders.size, 3);
  assert.deepEqual([...cloud.files.values()].map(({ id, parents }) => ({ id, parents })), before);
  for (const item of [first, second]) assert.deepEqual(await kinds(item), []);
});

test('a rename that fails or loses its answer never stops sync or makes a second folder', async t => {
  for (const when of ['before', 'after']) {
    const { cloud, first, app } = await earlier(t);
    cloud.failRename(when);
    await add(first, '03', 'three');
    assert.equal((await first.sync()).kind, 'synced');
    assert.equal(app.name, when === 'after' ? 'Hair Stills' : 'HairStills');
    cloud.failRename('');
    await settle(first);
    assert.equal(app.name, 'Hair Stills');
    assert.equal(cloud.folders.size, 3);
  }
});

test('two devices renaming at the same moment, and a new device, keep one journal', async t => {
  const { cloud, first, second } = await earlier(t);
  await Promise.all([first.sync(), second.sync()]);
  await settle(first, second);
  assert.equal(cloud.folders.size, 3);
  const third = await join(cloud, first.vault.journalId);
  assert.deepEqual(notes(third), ['one', 'two']);
  assert.equal((await third.sync()).kind, 'synced');
  assert.equal(cloud.folders.size, 3);
  third.vault.close();
});

test('with both names in Drive nothing is renamed, both are read and the one with the journal is used', async t => {
  const { cloud, first, second, app } = await earlier(t);
  // An empty folder with the new name, even if it is older.
  cloud.folders.set('beside', { ...app, id: 'beside', name: 'Hair Stills', createdTime: '1970-01-01T00:00:00.000Z', appProperties: { ...app.appProperties } });
  await add(first, '03', 'three');
  await add(second, '04', 'four');
  await settle(first, second);
  await settle(first);
  assert.equal(app.name, 'HairStills');
  assert.deepEqual(cloud.renames, []);
  assert.equal(cloud.folders.size, 4);
  assert.equal(new Set([...cloud.files.values()].map(file => file.parents[0])).size, 1);
  // A version of the journal in the other folder is read as well.
  cloud.folders.set('beside-journals', { ...folder(cloud, 'Journals'), id: 'beside-journals', parents: ['beside'] });
  cloud.files.get((await first.persistence.read()).head).parents = ['beside-journals'];
  const third = await join(cloud, first.vault.journalId);
  assert.deepEqual(notes(third), ['four', 'one', 'three', 'two']);
  third.vault.close();
});

test('without internet nothing changes, and the next connection finds the folder', async t => {
  const { cloud, first, app } = await earlier(t);
  await add(first, '03', 'three');
  const offline = createCloud(owner.token, new AbortController().signal, async () => { throw TypeError('Failed to fetch'); });
  await assert.rejects(first.sync(undefined, { api: offline }), { code: 'REQUEST_FAILED' });
  assert.deepEqual([app.name, cloud.folders.size], ['HairStills', 3]);
  assert.equal((await first.sync()).kind, 'synced');
  assert.deepEqual([app.name, cloud.folders.size], ['Hair Stills', 3]);
});

test('of two devices that start a first journal, the later one sees the earlier one', async () => {
  const cloud = simulatedDrive();
  const start = async id => {
    const api = cloud.api();
    await api.checkFolder();
    return { api, others: await api.claimSetup(id) };
  };
  const a = await start('a'), b = await start('b');
  assert.deepEqual([a.others, b.others], [[], ['setup-a']]);
  // The later one took its mark back. After waiting it can go on.
  assert.deepEqual(Object.keys(folder(cloud, 'Hair Stills').appProperties).filter(key => key.startsWith('setup-')), ['setup-a']);
  assert.deepEqual((await start('a')).others, []);
  assert.deepEqual(await b.api.claimSetup('b', b.others), []);
  // At the very same moment at most one goes on.
  const both = await Promise.all([start('c'), start('d')]);
  assert.ok(both.filter(({ others }) => !others.length).length <= 1);
  // A mark that is long past counts for nothing.
  const app = folder(cloud, 'Hair Stills');
  for (const key of Object.keys(app.appProperties)) if (key.startsWith('setup-')) app.appProperties[key] = '1000';
  assert.deepEqual((await start('e')).others, []);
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
