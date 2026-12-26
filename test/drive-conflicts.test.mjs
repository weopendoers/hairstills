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

test('three devices that changed one check-in all ask, and one round of answers gives them the same notes', async t => {
  const { cloud, items: [a, b, c] } = await group(t, 3, session('01', 'base'));
  const [{ id }] = a.store.get().sessions;
  const row = (first, day, text) => ({ ...session(day, text), id: first + crypto.randomUUID().slice(1) });
  // Two devices know the check-in of day 2, the third one does not. Lists that
  // grew from different versions then have a different order.
  await note(a, id, 'first change');
  await edit(a, next => { next.sessions.push(row('f', '02', 'day two')); });
  await settle(a);
  await settle(c);
  await note(a, id, 'from a');
  await edit(a, next => { next.sessions.push(row('0', '03', 'day three')); });
  await note(b, id, 'from b');
  await note(c, id, 'from c');
  for (const item of [b, c]) await settle(item);
  const engines = [a, b, c].map(item => createJournalSync({ ...item, drive: { connection: owner }, connect: cloud.api }));
  t.after(() => { for (const engine of engines) engine.close(); });
  const everyone = async () => {
    for (let round = 0; round < 6; round++) for (const engine of engines) await engine.run();
  };
  await everyone();
  // The question is there, it stays, and nothing is sent while it waits.
  for (const engine of engines) {
    assert.match(engine.read().statusText, /One check-in was changed on two devices/);
    assert.deepEqual(engine.read().question.checkIns.map(item => item.id), [id]);
  }
  const uploads = cloud.puts.length;
  await everyone();
  assert.equal(cloud.puts.length, uploads);
  let answers = 0;
  for (; engines[0].read().question; answers++) {
    assert.ok(answers < 3);
    await engines[0].run({ ...engines[0].read().question, choices: { [id]: 'both' } });
    for (let i = 0; i < 6; i++) await engines[0].run();
  }
  await everyone();
  for (const [index, item] of [a, b, c].entries()) {
    assert.deepEqual([engines[index].read().result.kind, engines[index].read().question], ['synced', null]);
    assert.deepEqual(notes(item).slice(0, 2), ['day three', 'day two']);
    assert.deepEqual(notes(item)[2].split('\n').sort(), ['from a', 'from b', 'from c']);
    assert.equal(notes(item).length, 3);
  }
});

test('a check-in deleted while a question is open does not come and go without end', async t => {
  const { cloud, items: [a, b, c] } = await group(t, 3, session('01', 'base'));
  const [{ id }] = a.store.get().sessions;
  await note(a, id, 'first change');
  await add(a, '02', 'deleted later');
  await settle(a);
  await settle(c);
  // This device takes over day 2 while its own change waits for an answer.
  await note(b, id, 'from b');
  assert.equal((await settle(b)).kind, 'conflict');
  await note(c, id, 'from c');
  await edit(c, next => { next.sessions = next.sessions.filter(row => row.id === id); });
  await note(a, id, 'from a');
  for (let round = 0; round < 10; round++) for (const item of [c, a, b]) await item.sync();
  const uploads = cloud.puts.length;
  let last;
  for (let round = 0; round < 6; round++) for (const item of [c, a, b]) {
    last = await item.sync();
    assert.equal(last.kind, 'conflict');
  }
  assert.equal(cloud.puts.length, uploads);
  for (let i = 0; i < 12 && last.kind !== 'synced'; i++) last = await b.sync(last.kind === 'conflict' ? { ...last, choices: { [id]: 'both' } } : null);
  await each(a, c, b);
  for (const item of [a, b, c]) {
    assert.deepEqual(notes(item), notes(a));
    const text = notes(item).find(text => text !== 'deleted later');
    assert.deepEqual(text.split('\n').sort(), ['from a', 'from b', 'from c']);
    assert.equal((await item.sync()).kind, 'synced');
  }
});

test('a change that is undone after an answer is taken over while another question waits', async t => {
  const { items: [a, b, c] } = await group(t, 3, session('01', 'base'), session('03', 'three'));
  const [{ id }, { id: third }] = a.store.get().sessions;
  await note(a, id, 'from a');
  await note(a, third, 'changed on a');
  await note(b, id, 'from b');
  await note(c, id, 'from c');
  await settle(b);
  await settle(a);
  const day3 = item => item.store.get().sessions.find(row => row.id === third).notes;
  const question = await settle(c);
  assert.equal(day3(c), 'changed on a');
  // C answers about A. The question about B stays open.
  let last = question;
  for (let i = 0; i < 4 && last.checkIns[0].right.notes !== 'from b'; i++) {
    await c.sync({ ...last, choices: { [id]: 'left' } });
    last = await settle(c);
  }
  assert.equal(last.checkIns[0].right.notes, 'from b');
  await note(a, id, 'from a again');
  await note(a, third, 'three');
  await a.sync();
  assert.equal((await settle(c)).kind, 'conflict');
  assert.equal(day3(c), 'three');
});

test('keeping both works when the photo of one device is an earlier photo on the other', () => {
  const row = session('01', 'base'), base = { ...emptyJournal(), sessions: [row] };
  const [first, second] = [session('01').photos.front, session('01').photos.front];
  const old = photo => ({ view: 'front', photo, date: row.date, condition: row.condition });
  const taken = (photo, ...history) => ({ ...base, sessions: [{ ...row, photos: { front: photo }, history: history.map(old) }] });
  const left = taken(first, row.photos.front), right = taken(second, row.photos.front, first);
  for (const [a, b] of [[left, right], [right, left]]) {
    const { journal, conflicts } = mergeJournals(base, a, b, { choices: { [row.id]: 'both' } });
    assert.deepEqual(conflicts, []);
    const [joined] = journal.sessions;
    assert.equal(joined.photos.front.id, a.sessions[0].photos.front.id);
    assert.deepEqual([joined.photos.front, ...joined.history.map(item => item.photo)].map(photo => photo.id).sort(),
      [row.photos.front, first, second].map(photo => photo.id).sort());
  }
});

// What a person did last wins, also while a question about another check-in waits.
const last = {
  'a new check-in is deleted again': [item => add(item, '02', 'new'), item => drop(item, '02'), ['three']],
  'a change is undone': [item => setDay(item, '03', 'other'), item => setDay(item, '03', 'three'), ['three']],
  'a check-in is changed twice': [item => setDay(item, '03', 'other'), item => setDay(item, '03', 'third'), ['third']],
};
const drop = (item, day) => edit(item, next => { next.sessions = next.sessions.filter(row => !row.date.endsWith(day)); });
const setDay = (item, day, text) => edit(item, next => { next.sessions.find(row => row.date.endsWith(day)).notes = text; });
for (const [name, [first, then, expected]] of Object.entries(last)) for (const size of [2, 3]) for (const by of [0, 1]) {
  test(`while a question waits, ${name} (${size} devices, answered on ${'ab'[by]})`, async t => {
    const { items } = await group(t, size, session('01', 'base'), session('03', 'three'));
    const [a, b] = items, [{ id }] = a.store.get().sessions;
    const everyone = async () => { for (let round = 0; round < 4; round++) for (const item of items) await item.sync(); };
    await note(a, id, 'from a');
    await note(b, id, 'from b');
    await everyone();
    await first(a);
    await everyone();
    await then(a);
    await everyone();
    let result;
    for (let i = 0; i < 8 && result?.kind !== 'synced'; i++) {
      if (result?.kind === 'conflict') assert.deepEqual(result.checkIns.map(item => item.id), [id]);
      result = await items[by].sync(result?.kind === 'conflict' ? { ...result, choices: { [id]: 'both' } } : null);
    }
    await each(...items);
    for (const item of items) assert.deepEqual(notes(item).filter(text => !text.startsWith('from')), expected);
  });
}

test('a takeover and its record are saved together or not at all', async t => {
  const { items: [a, b], cloud } = await group(t, 2, session('01', 'base'));
  const [{ id }] = a.store.get().sessions;
  await note(a, id, 'from a');
  await add(a, '02', 'new on a');
  await note(b, id, 'from b');
  await settle(a);
  // The journal cannot be saved. Nothing may claim that day 2 was here.
  const update = b.store.update;
  b.store.update = async () => { throw new Error('The browser storage is full.'); };
  await assert.rejects(async () => { for (let i = 0; i < 4; i++) await b.sync(); }, /storage is full/);
  b.store.update = update;
  await add(b, '03', 'new on b');
  let result = await b.sync();
  assert.ok(!(await cloud.api().listJournals(b.vault.journalId)).some(file => file.took && !notes(b).includes('new on a')));
  // The page closes right after the journal was saved. The record is not lost.
  const { items: [c, d], cloud: other } = await group(t, 2, session('01', 'base'));
  const [row] = c.store.get().sessions;
  await note(c, row.id, 'from c');
  await add(c, '02', 'new on c');
  await note(d, row.id, 'from d');
  await settle(c);
  const save = d.store.update;
  d.store.update = async (...rest) => { await save(...rest); throw new Error('The page was closed.'); };
  await assert.rejects(async () => { for (let i = 0; i < 4; i++) await d.sync(); }, /page was closed/);
  d.store.update = save;
  await settle(d);
  assert.ok((await other.api().listJournals(d.vault.journalId)).some(file => file.took?.[0].open.includes(row.id.slice(0, 8))));
  result = await settle(b);
  assert.equal(result.kind, 'conflict');
  await b.sync({ ...result, choices: { [id]: 'both' } });
  await each(b, a);
  for (const item of [a, b]) assert.deepEqual(notes(item), ['from b\nfrom a', 'new on a', 'new on b']);
});

test('pausing sync forgets which states an open question already had', async t => {
  const { cloud, items: [a, b] } = await group(t, 2, session('01', 'base'));
  const [{ id }] = a.store.get().sessions;
  await note(a, id, 'from a');
  await add(a, '02', 'new on a');
  await note(b, id, 'from b');
  await settle(a);
  assert.equal((await settle(b)).kind, 'conflict');
  assert.ok((await b.persistence.read()).taken.length);
  const engine = createJournalSync({ ...b, drive: { connection: owner }, connect: cloud.api });
  t.after(() => engine.close());
  await engine.run();
  await engine.configure(false);
  assert.equal((await b.persistence.read()).taken, null);
});

test('keeping both adds only note lines that are not there yet', () => {
  const row = session('01', 'base'), base = { ...emptyJournal(), sessions: [row] };
  const change = notes => ({ ...base, sessions: [{ ...row, notes }] });
  const text = (left, right) => mergeJournals(base, change(left), change(right), { choices: { [row.id]: 'both' } }).journal.sessions[0].notes;
  assert.equal(text('from a\nfrom b', 'from b'), 'from a\nfrom b');
  assert.equal(text('from a\nfrom b', 'from b\nfrom c'), 'from a\nfrom b\nfrom c');
  assert.equal(text('dry\n\nlong', 'cut'), 'dry\n\nlong\ncut');
  assert.equal(text('dry\n\nlong', 'wet\n\nshort'), 'dry\n\nlong\nwet\n\nshort');
  assert.equal(text('dry\n\nlong', 'dry\n\nshort\n\nlong'), 'dry\n\nlong\n\nshort');
  assert.equal(text('', 'cut'), 'cut');
  assert.equal(text('cut', ''), 'cut');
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
