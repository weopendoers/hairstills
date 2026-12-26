import assert from 'node:assert/strict';
import test from 'node:test';
import { mountConclusion, conclusionLine, readConclusion, writeConclusion } from '../src/compare-conclusion.mjs';
import { emptyJournal } from '../src/shared.mjs';

const older = 'Jan 8, 2026', newer = 'Jul 8, 2026';

test('a conclusion is one line of the note and leaves all other text alone', () => {
  const line = conclusionLine(older, 'Looks the same', 'Same light');
  assert.equal(line, 'Compared with Jan 8, 2026: Looks the same. Same light');
  assert.equal(writeConclusion('', older, line), line);
  const notes = writeConclusion('New shampoo.\n\nDry day', older, line);
  assert.equal(notes, 'New shampoo.\n\nDry day\n' + line);
  assert.deepEqual(readConclusion(notes, older), { text: 'Looks the same. Same light', verdict: 'Looks the same', words: 'Same light' });
  const changed = writeConclusion(notes + '\nLater text', older, conclusionLine(older, 'Not sure'));
  assert.equal(changed, 'New shampoo.\n\nDry day\nCompared with Jan 8, 2026: Not sure.\nLater text');
  assert.equal(writeConclusion(changed, older), 'New shampoo.\n\nDry day\nLater text');
  assert.equal(writeConclusion('Only a note', older), 'Only a note');
  // Another date, or the second check-in of the same day, has its own line.
  assert.equal(readConclusion(changed, 'Apr 9, 2026'), undefined);
  assert.equal(readConclusion(changed, 'Jan 8, 2026 · Check-in 2'), undefined);
  // Text edited by hand still shows, and none of it is lost on a change.
  assert.deepEqual(readConclusion('Compared with Jan 8, 2026: better at the crown', older),
    { text: 'better at the crown', verdict: undefined, words: 'better at the crown' });
});

class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this[name] = value; }
  focus() {}
  all(tag) { return this.children.flatMap(node => [...(node.tag === tag ? [node] : []), ...node.all(tag)]); }
  button(text) { return this.all('button').find(node => node.textContent === text); }
}

function mounted(t, change) {
  const prior = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  t.after(() => { globalThis.document = prior; });
  const session = (id, date, notes) => ({ id, date, created: 1, condition: 'dry', notes, photos: {} });
  const journal = { ...emptyJournal(), sessions: [session('jan', '2026-01-08', 'First'), session('jul', '2026-07-08', 'Second')] };
  change?.(journal);
  const notices = [];
  const view = mountConclusion({ get: () => journal, notify: text => notices.push(text), update: async fn => {
    const next = structuredClone(journal);
    fn(next);
    Object.assign(journal, next);
  } }, { dateLabels: new Map([['jan', older], ['jul', newer]]), signal: new AbortController().signal });
  view.show([[...journal.sessions]]);
  const save = async () => {
    const [same] = view.node.all('input');
    same.dispatchEvent(new Event('change'));
    view.node.button('Save').dispatchEvent(new Event('click'));
    await new Promise(resolve => setImmediate(resolve));
  };
  return { journal, notices, view, save };
}

test('an open edit of the newer check-in keeps its own text and gains the line', async t => {
  const { journal, notices, save } = mounted(t, journal => {
    journal.draft = { ...journal.sessions[1], notes: 'Second, unsaved words' };
  });
  await save();
  const line = 'Compared with Jan 8, 2026: Looks the same.';
  assert.deepEqual(journal.sessions.map(({ notes }) => notes), ['First', 'Second\n' + line]);
  assert.equal(journal.draft.notes, 'Second, unsaved words\n' + line);
  assert.deepEqual(notices, ['Conclusion saved.']);
});

test('a full note or a changed date saves nothing and keeps the answer', async t => {
  const full = mounted(t, journal => { journal.sessions[1].notes = 'x'.repeat(1990); });
  await full.save();
  assert.equal(full.journal.sessions[1].notes.length, 1990);
  assert.match(full.notices[0], /note of Jul 8, 2026 is full/);
  assert.ok(!full.view.node.button('Save').disabled);
  const moved = mounted(t);
  moved.journal.sessions[0].date = '2026-01-09';
  await moved.save();
  assert.equal(moved.journal.sessions[1].notes, 'Second');
  assert.match(moved.notices[0], /check-ins changed/);
});

test('it asks only about dates with photos to compare', t => {
  const { view, journal } = mounted(t);
  assert.equal(view.node.hidden, false);
  view.show([[...journal.sessions]], 'someone-else');
  assert.equal(view.node.hidden, true);
  view.show([]);
  assert.equal(view.node.hidden, true);
});
