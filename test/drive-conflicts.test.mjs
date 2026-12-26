import assert from 'node:assert/strict';
import test from 'node:test';
import { createJournalSync } from '../src/journal-sync.mjs';
import { mergeJournals } from '../src/journal-sync-merge.mjs';
import { onlySmaller } from '../src/photo-copies.mjs';
import { create, restore, validate } from '../src/vault.mjs';
import { emptyJournal } from '../src/shared.mjs';
import { device, hash, jpeg, memoryDatabase, owner, password, session, simulatedDrive } from './fixtures/journal-drive.mjs';

const notes = item => item.store.get().sessions.map(row => row.notes).sort();
const edit = (item, change) => item.store.update(change);
const note = (item, id, text) => edit(item, next => { next.sessions.find(row => row.id === id).notes = text; });
const add = (item, day, text) => edit(item, next => { next.sessions.push(session(day, text)); });
async function settle(...items) {
  let last;
  for (const item of items) for (let i = 0; i < 6 && last?.kind !== 'synced'; i++) {
    last = await item.sync();
    if (last.kind === 'conflict') break;
  }
  return last;
}
async function each(...items) {
  for (let round = 0; round < 3; round++) for (const item of items) await settle(item);
}

async function group(t, size, ...rows) {
  const cloud = simulatedDrive();
  const journal = emptyJournal();
  journal.sessions = rows;
  let database = globalThis.indexedDB = memoryDatabase();
  const first = await device(await create(password, journal), database, cloud, null);
  await first.sync();
  const [head] = await cloud.api().listJournals();
  const items = [first];
  while (items.length < size) {
    database = globalThis.indexedDB = memoryDatabase();
    items.push(await device(await restore(await cloud.api().downloadJournal(head), password), database, cloud, head.id));
  }
  t.after(() => { for (const item of items) item.vault.close(); });
  return { cloud, items, head };
}

for (const choice of ['left', 'right', 'both']) {
  test('an answer about one check-in never drops another one (' + choice + ')', async t => {
    const { items: [a, b, c] } = await group(t, 3, session('01', 'base'), session('02', 'same'));
    const [{ id }] = a.store.get().sessions;
    await note(a, id, 'from a');
    await add(a, '03', 'new on a');
    await note(b, id, 'from b');
    await add(b, '04', 'new on b');
    await add(c, '05', 'new on c');
    await settle(a);
    let question = await settle(b);
    assert.equal(question.kind, 'conflict');
    assert.deepEqual(question.checkIns.map(item => [item.id, item.left.notes, item.right.notes]), [[id, 'from b', 'from a']]);
    // Everything that does not conflict is already here, and is sent on.
    assert.deepEqual(notes(b), ['from b', 'new on a', 'new on b', 'same']);
    await each(c, a, b);
    assert.deepEqual(notes(a), ['from a', 'new on a', 'new on b', 'new on c', 'same']);
    // New work still syncs while the question is open.
    await add(b, '06', 'later on b');
    await each(b, a);
    assert.ok(notes(a).includes('later on b'));
    question = await settle(b);
    await b.sync({ ...question, choices: { [id]: choice } });
    await each(b, a, c);
    const kept = { left: ['from b'], right: ['from a'], both: ['from b\nfrom a'] }[choice];
    for (const item of [a, b, c]) {
      assert.deepEqual(notes(item), [...kept, 'later on b', 'new on a', 'new on b', 'new on c', 'same'].sort());
      assert.equal((await settle(item)).kind, 'synced');
    }
  });
}

test('an open question causes no uploads and no repeated downloads', async t => {
  const { cloud, items: [a, b] } = await group(t, 2, session('01', 'base'));
  const [{ id }] = a.store.get().sessions;
  await note(a, id, 'from a');
  await note(b, id, 'from b');
  await each(a, b);
  const engine = createJournalSync({ ...b, drive: { connection: owner }, connect: cloud.api });
  t.after(() => engine.close());
  await engine.run();
  const { question, result } = engine.read();
  assert.equal(question, result);
  assert.match(engine.read().statusText, /One check-in was changed on two devices/);
  const uploads = cloud.puts.length;
  const media = () => cloud.requests.filter(item => item.media).length;
  const downloads = media();
  await engine.run();
  assert.equal(engine.read().question, question);
  assert.deepEqual([cloud.puts.length, media()], [uploads, downloads]);
  // An answer waits for a check that is already running.
  const checking = engine.run();
  await engine.run({ ...question, choices: { [id]: 'both' } });
  await checking;
  await engine.run();
  assert.deepEqual([engine.read().result.kind, engine.read().question], ['synced', null]);
  await each(a);
  assert.deepEqual(notes(a), ['from b\nfrom a']);
});

test('versions without a common past are joined and nothing is dropped', async t => {
  const { items: [a, b], cloud, head } = await group(t, 2, session('01', 'base'), session('02', 'same'));
  const [{ id }] = a.store.get().sessions;
  await add(a, '03', 'new on a');
  await note(b, id, 'from b');
  // Neither device remembers the version that was deleted.
  for (const item of [a, b]) {
    const { base, seen, ...saved } = await item.persistence.read();
    await item.persistence.write(await item.persistence.read(), { ...saved, head: null, revision: null, fingerprint: null });
  }
  cloud.files.delete(head.id);
  await settle(a);
  const question = await settle(b);
  assert.deepEqual(question.checkIns.map(item => item.id), [id]);
  await b.sync({ ...question, choices: { [id]: 'left' } });
  await each(b, a);
  for (const item of [a, b]) assert.deepEqual(notes(item), ['from b', 'new on a', 'same']);
});

test('keeping both makes a second check-in when dates or scores differ', () => {
  const row = session('01', 'base');
  const base = { ...emptyJournal(), sessions: [row] };
  const change = edit => { const copy = structuredClone(base); edit(copy.sessions[0]); return copy; };
  const left = change(item => { item.date = '2026-02-02'; item.notes = 'left'; });
  const right = change(item => {
    item.date = '2026-03-03';
    item.notes = 'right';
    item.photos.front = { id: crypto.randomUUID(), blob: jpeg(),
      remote: { fileId: 'file', sha256: 'a'.repeat(64), sourceId: crypto.randomUUID(), preview: true } };
  });
  const { journal, conflicts } = mergeJournals(base, left, right, { choices: { [row.id]: 'both' } });
  validate(journal);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(journal.sessions.map(item => [item.date, item.notes]), [['2026-02-02', 'left'], ['2026-03-03', 'right']]);
  // The first one keeps the link to the full photo of the other version.
  assert.deepEqual(journal.sessions[0].history.map(item => item.photo), [right.sessions[0].photos.front]);
  assert.equal(onlySmaller(journal.sessions[1].photos.front), true);
  assert.equal(journal.sessions[1].photos.front.blob, right.sessions[0].photos.front.blob);
  // Keeping both of a deleted check-in keeps the one that is left.
  const deleted = { ...base, sessions: [] };
  for (const sides of [[deleted, left], [left, deleted]]) {
    assert.deepEqual(mergeJournals(base, ...sides, { choices: { [row.id]: 'both' } }).journal.sessions, left.sessions);
  }
});

// Up to 0.15.1 a conflict was answered with one whole version.
async function useWholeVersion(cloud, item) {
  const { head } = await item.persistence.read();
  const api = cloud.api(), files = await api.listJournals(item.vault.journalId);
  const other = files.filter(file => file.id !== head && !files.some(child => child.parents.includes(file.id)));
  assert.equal(other.length, 1);
  const { blob, revision } = await item.vault.committedBackup();
  const record = { id: 'whole-version-' + files.length, journalId: item.vault.journalId, revision, parents: [head, other[0].id],
    size: blob.size, sha256: hash(Buffer.from(await blob.arrayBuffer())) };
  await api.publishJournal(record, blob, async start => start?.());
  return record.id;
}

for (const later of [false, true]) {
  test('a whole version chosen on 0.15.1 removes nothing else here' + (later ? ', even with newer edits' : ''), async t => {
    const { cloud, items: [a, b, c] } = await group(t, 3, session('01', 'base'), session('02', 'same'), session('03', 'delete me'));
    const [{ id }, same, gone] = a.store.get().sessions;
    await note(b, id, 'from old');
    await add(b, '04', 'new on old');
    await settle(b);
    await note(a, id, 'from new');
    await note(a, same.id, 'edited on new');
    await edit(a, next => { next.sessions = next.sessions.filter(row => row.id !== gone.id); });
    await add(a, '05', 'new on new');
    assert.equal((await settle(a)).kind, 'conflict');
    await useWholeVersion(cloud, b);
    if (later) await add(a, '06', 'later on new');
    for (let round = 0; round < 3; round++) { await settle(a); await settle(c); }
    const wanted = ['edited on new', 'from old', ...later ? ['later on new'] : [], 'new on new', 'new on old'];
    for (const item of [a, c]) {
      assert.deepEqual(notes(item), wanted);
      assert.equal((await settle(item)).kind, 'synced');
    }
    // A later deletion stays a deletion.
    await edit(a, next => { next.sessions = next.sessions.filter(row => row.notes !== 'new on new'); });
    await each(a, c);
    for (const item of [a, c]) assert.ok(!notes(item).includes('new on new'));
  });
}

test('Keep both lists a photo once that one side shows and the other replaced', () => {
  const row = session('04', 'Start'), old = row.photos.front;
  const picture = text => ({ id: crypto.randomUUID(), blob: new Blob([text], { type: 'image/jpeg' }) });
  const journal = item => ({ ...emptyJournal(), sessions: [item] });
  const earlier = photo => ({ view: 'front', date: row.date, condition: row.condition, photo });
  const left = { ...row, notes: 'Left' };
  const right = { ...row, notes: 'Right', photos: { front: picture('new') }, history: [earlier(old)] };
  // Without a common version, the photo is on the left and in the history on the right.
  const { journal: both, conflicts } = mergeJournals(null, journal(left), journal(right), { choices: { [row.id]: 'both' } });
  assert.deepEqual(conflicts, []);
  const ids = both.sessions.flatMap(item => [...Object.values(item.photos), ...(item.history ?? []).map(entry => entry.photo)]).map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(old.id) && ids.includes(right.photos.front.id));
  assert.match(both.sessions.map(item => item.notes).join(), /Left[^]*Right/);
});
