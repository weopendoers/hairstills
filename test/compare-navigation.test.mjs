import assert from 'node:assert/strict';
import test from 'node:test';
import { mountCompare } from '../src/compare.mjs';
import { emptyJournal } from '../src/shared.mjs';

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.className = '';
    this.children = [];
    this.dataset = {};
    this.style = { setProperty(key, value) { this[key] = String(value); } };
  }
  get firstChild() { return this.children[0]; }
  get valueAsNumber() { return Number(this.value); }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this[name] = value; }
  focus() { document.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  change(value, event = 'change') { this.value = value; this.dispatchEvent(new Event(event)); }
  querySelectorAll(selector) {
    const match = node => selector === 'input:checked' ? node.tag === 'input' && node.checked :
      selector === node.tag || node.className.split(' ').includes(selector.slice(1));
    return this.children.flatMap(node => [...(match(node) ? [node] : []), ...node.querySelectorAll(selector)]);
  }
  one(selector) { return this.querySelectorAll(selector)[0]; }
  button(text) { return this.querySelectorAll('button').find(node => node.textContent === text); }
}

const custom = 'custom-11111111-1111-4111-8111-111111111111';
const photo = id => ({ id, blob: new Blob([id], { type: 'image/jpeg' }) });
const ids = ['jan', 'apr', 'jul'];
function fixture(t, options = { sessionIds: ids, views: [custom] }, chatAvailable = true) {
  const prior = globalThis.document;
  globalThis.document = new Element('document');
  document.createElement = tag => new Element(tag);
  const controller = new AbortController();
  const journal = emptyJournal();
  journal.prefs.custom = [{ id: custom, label: 'Crown' }];
  journal.prefs.baseline = 'jul';
  journal.sessions = ids.map((id, i) => ({
    id, created: i, date: ['2026-01-08', '2026-04-09', '2026-07-08'][i],
    condition: i === 1 ? 'wet' : 'dry',
    photos: { crown: photo(id), ...(i !== 1 ? { [custom]: photo(id + '-custom') } : {}) },
  }));
  journal.sessions[0].history = [{ view: custom, photo: photo('archived'), condition: 'damp', date: '2025-12-23' }];
  const root = new Element('main');
  const navigation = [], notices = [];
  const cleanup = mountCompare(root, {
    options, chatAvailable, signal: controller.signal,
    get: () => journal, update: async fn => fn(journal),
    go: (...args) => navigation.push(args), notify: message => notices.push(message),
  });
  t.after(() => {
    cleanup();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  });
  return { root, navigation, notices, journal, controller, cleanup };
}

test('photos start with tools collapsed and shortcuts preserve a later pin', t => {
  const { root, navigation, notices, journal } = fixture(t);
  assert.ok(root.querySelectorAll('.compare-panel').every(panel => panel.hidden));
  assert.equal(root.querySelectorAll('img').length, 3);
  assert.equal(root.one('.compare-missing').textContent, 'No photo for this angle');
  assert.ok(root.one('.compare-wetness').hidden); // April lacks this custom angle.
  root.button('Dates · 3').click();
  assert.equal(root.button('12 months ago').disabled, true);
  root.button('Previous').click();
  assert.equal(document.activeElement, root.button('Dates · 2'));
  assert.equal(root.one('.compare-missing').textContent, 'No photo for this angle');
  assert.equal(journal.prefs.baseline, 'jul');
  root.button('Dates · 2').click();
  root.button('6 months ago').click();
  root.button('Review').click();
  assert.deepEqual(navigation, []);
  root.button('Review with AI').click();
  root.button('Ask in chat').click();
  const selected = { sessionIds: ['jan', 'jul'], views: [custom] };
  assert.deepEqual(navigation, [['ai', { ...selected, baselineId: 'jul' }], ['chat', selected]]);
  journal.sessions[0] = { ...journal.sessions[0], photos: { [custom]: photo('retake') } };
  root.button('Ask in chat').click();
  root.button('Review with AI').click();
  assert.equal(navigation.length, 2);
  assert.equal(notices.length, 2);
});

test('timeline includes missing slots, pauses on hide and scrub, stops at the end and cleans up', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { root, controller, cleanup } = fixture(t);
  root.one('select').change('timeline');
  const slider = root.one('.compare-playback').one('input');
  assert.equal(slider.valueAsNumber, 1);
  root.button('Play').click();
  t.mock.timers.tick(1500);
  assert.equal(root.one('img'), undefined);
  assert.equal(slider['aria-valuetext'], 'Apr 9, 2026');
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(3000);
  assert.equal(slider.valueAsNumber, 2);
  document.hidden = false;
  root.button('Play').click();
  t.mock.timers.tick(1500);
  assert.equal(slider.valueAsNumber, 3);
  assert.ok(root.button('Play'));
  root.button('Play').click();
  assert.equal(slider.valueAsNumber, 1);
  slider.change(2, 'input');
  t.mock.timers.tick(3000);
  assert.equal(slider.valueAsNumber, 2);
  root.button('Play').click();
  controller.abort();
  t.mock.timers.tick(3000);
  assert.equal(slider.valueAsNumber, 2);
  cleanup();
  assert.deepEqual(root.children, []);
});

test('alignment follows only the exact pair across split mode and resets separately from zoom', t => {
  const { root, journal } = fixture(t, { sessionIds: ids, views: ['crown'] }, false);
  const original = structuredClone(journal);
  assert.equal(root.button('Ask in chat'), undefined);
  assert.equal(root.one('.compare-wetness').hidden, false);
  root.button('Zoom').click();
  root.one('.compare-toolbar').one('input').change(150, 'input');
  assert.equal(root.one('.compare-results').style['--compare-zoom'], '1.5');
  root.button('Zoom · 150%').click();
  const alignments = root.querySelectorAll('.compare-alignment');
  assert.equal(alignments[0].one('input'), undefined);
  alignments[0].dispatchEvent(new Event('toggle'));
  alignments[0].one('input').change(17, 'input');
  const targets = root.querySelectorAll('.compare-card');
  assert.equal(targets[0].style['--compare-shift-x'], undefined);
  assert.equal(targets[1].style['--compare-shift-x'], '17%');
  assert.equal(targets[3].style['--compare-shift-x'], undefined);
  root.one('select').change('split');
  root.querySelectorAll('select').at(-1).change('jan');
  const target = root.one('.compare-split-stage').firstChild;
  assert.equal(target.style['--compare-shift-x'], '17%');
  root.one('.compare-alignment').button('Reset').click();
  assert.equal(target.style['--compare-shift-x'], '0%');
  assert.equal(root.one('.compare-results').style['--compare-zoom'], '1.5');
  assert.deepEqual(journal, original);
});

test('saved evidence has no history shortcuts or review actions and uses the archived source', t => {
  const { root } = fixture(t, { sessionIds: ids, views: [custom], photoIds: ['archived', 'jul-custom'] });
  assert.equal(root.button('Previous'), undefined);
  assert.equal(root.button('Review'), undefined);
  assert.equal(root.button('Ask in chat'), undefined);
  assert.equal(root.querySelectorAll('img').length, 2);
  assert.ok(root.querySelectorAll('img').some(img => img.alt.endsWith('Dec 23, 2025')));
  assert.ok(root.querySelectorAll('span').some(item => item.textContent === 'Earlier photo version'));
});

test('a concurrent pin survives and a failed pin restores the last displayed selection', async t => {
  const { root, journal, notices, navigation } = fixture(t);
  journal.prefs.baseline = 'apr';
  const baseline = root.querySelectorAll('select')[1];
  baseline.change('jan');
  assert.ok(root.button('Review with AI').disabled);
  assert.ok(root.button('Ask in chat').disabled);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(journal.prefs.baseline, 'apr');
  assert.equal(baseline.value, 'jul');
  assert.ok(notices[0].includes('Refresh Compare'));
  assert.deepEqual(navigation, []);
});

test('changing the baseline saves only an explicit pin and updates the AI reference', async t => {
  const { root, journal, navigation } = fixture(t);
  root.querySelectorAll('select')[1].change('jan');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(journal.prefs.baseline, 'jan');
  root.button('Review').click();
  root.button('Review with AI').click();
  assert.deepEqual(navigation, [['ai', { sessionIds: ids, views: [custom], baselineId: 'jan' }]]);
});

test('a filtered finding preserves P3 and P4 including the archived photo', t => {
  const { root } = fixture(t, { sessionIds: ids, views: [custom], photoIds: ['archived', 'jul-custom'],
    photoNumbers: { archived: 3, 'jul-custom': 4 } });
  assert.deepEqual(root.querySelectorAll('strong').map(node => node.textContent),
    ['P4 · Jul 8, 2026', 'P3 · Dec 23, 2025']);
  assert.equal(root.querySelectorAll('img').length, 2);
});

test('manual sources never acquire report numbers or report copy', t => {
  const { root } = fixture(t, { sessionIds: ['jan'], views: [custom], photoIds: ['jan-custom'] });
  assert.deepEqual(root.querySelectorAll('strong').map(node => node.textContent), ['Jan 8, 2026']);
  assert.equal(root.querySelectorAll('p').some(node => /report|request/.test(node.textContent)), false);
});
