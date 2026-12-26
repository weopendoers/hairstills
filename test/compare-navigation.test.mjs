import assert from 'node:assert/strict';
import test from 'node:test';
import { mountCompare } from '../src/compare.mjs';
import { forgetAlignments } from '../src/compare-adjust.mjs';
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
  get outerHTML() {
    const src = this.src ? ' src="' + this.src + '"' : '';
    return '<' + this.tag + src + '>' + (this.textContent ?? '') +
      this.children.map(child => child.outerHTML).join('') + '</' + this.tag + '>';
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  append(...items) { this.children.push(...items); for (const node of items) node.parent = this; }
  prepend(...items) { this.children.unshift(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this[name] = value; }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  getBoundingClientRect() { return { width: 400, height: 500 }; }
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

// Every select of the view except the mode, the baseline and the dates of a conclusion.
const against = root => root.one('.compare-tools').querySelectorAll('select').find(node => node.parent.firstChild.textContent.startsWith('Compare '));
const pressDivider = (root, key) => {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key });
  Object.defineProperty(event, 'target', { value: root.one('.compare-split-divider') });
  root.one('.compare-viewer').dispatchEvent(event);
};

const custom = 'custom-11111111-1111-4111-8111-111111111111';
const photo = id => ({ id, blob: new Blob([id], { type: 'image/jpeg' }) });
const ids = ['jan', 'apr', 'jul'];
function fixture(t, options = { sessionIds: ids, views: [custom] }, setup) {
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
  setup?.(journal);
  const root = new Element('main');
  const navigation = [], notices = [];
  const ctx = {
    options, signal: controller.signal,
    get: () => journal, update: async fn => fn(journal),
    go: (...args) => navigation.push(args), notify: message => notices.push(message),
  };
  const cleanup = mountCompare(root, ctx);
  t.after(() => {
    cleanup();
    forgetAlignments();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  });
  return { root, navigation, notices, journal, controller, cleanup, ctx };
}

test('photos start with tools collapsed and shortcuts preserve a later pin', t => {
  const { root, navigation, notices, journal } = fixture(t);
  assert.ok(root.querySelectorAll('.compare-panel').every(panel => panel.hidden));
  assert.equal(root.querySelectorAll('img').length, 3);
  assert.equal(root.one('.compare-missing').textContent, 'No photo for this angle');
  assert.ok(root.one('.compare-wetness').hidden); // April lacks this custom angle.
  root.button('Dates · 3').click();
  assert.equal(root.button('12 months ago').disabled, true);
  assert.equal(root.button('3 months ago'), undefined, 'Previous already offers April');
  root.button('Previous').click();
  assert.equal(document.activeElement, root.button('Dates · 2'));
  assert.equal(root.one('.compare-missing').textContent, 'No photo for this angle');
  assert.equal(journal.prefs.baseline, 'jul');
  root.button('Dates · 2').click();
  root.button('6 months ago').click();
  root.button('Ask AI').click();
  assert.deepEqual(navigation, []);
  root.button('AI review').click();
  root.button('Ask in chat').click();
  const selected = { sessionIds: ['jan', 'jul'], views: [custom] };
  assert.deepEqual(navigation, [['ai', { ...selected, baselineId: 'jul' }], ['chat', selected]]);
  journal.sessions[0] = { ...journal.sessions[0], photos: { [custom]: photo('retake') } };
  root.button('Ask in chat').click();
  root.button('AI review').click();
  assert.equal(navigation.length, 2);
  assert.equal(notices.length, 2);
});

test('timeline includes missing slots, pauses on hide and scrub, repeats until paused and cleans up', t => {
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
  t.mock.timers.tick(1500);
  assert.equal(slider.valueAsNumber, 1);
  root.button('Pause').click();
  t.mock.timers.tick(3000);
  assert.equal(slider.valueAsNumber, 1);
  root.button('Play').click();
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
  const { root, journal } = fixture(t, { sessionIds: ids, views: ['crown'] });
  const original = structuredClone(journal);
  assert.ok(root.button('Ask in chat'));
  assert.equal(root.one('.compare-wetness').hidden, false);
  root.button('+').click();
  assert.equal(root.one('.compare-results').style['--zoom'], '1.5');
  const alignments = root.querySelectorAll('.compare-alignment');
  assert.equal(alignments[0].one('input'), undefined);
  alignments[0].dispatchEvent(new Event('toggle'));
  alignments[0].one('input').change(17, 'input');
  const targets = root.querySelectorAll('.compare-card');
  // January is older than the baseline, so it is on the left and moves there.
  assert.match(targets[0].one('img').alt, /Jan 8/);
  assert.equal(targets[0].style['--compare-shift-x'], '17%');
  assert.equal(targets[1].style['--compare-shift-x'], undefined);
  assert.equal(targets[3].style['--compare-shift-x'], undefined);
  root.one('select').change('split');
  against(root).change('jan');
  const target = root.one('.compare-split-stage').children[1];
  assert.equal(target.style['--compare-shift-x'], '17%');
  root.one('.compare-alignment').button('Reset').click();
  assert.equal(target.style['--compare-shift-x'], '0%');
  assert.equal(root.one('.compare-results').style['--zoom'], '1.5');
  assert.deepEqual(journal, original);
});

test('alignment carries into the timeline and a later visit, and the split warns only about its own dates', t => {
  const { root, ctx, cleanup } = fixture(t, { sessionIds: ids, views: ['crown'] });
  const align = root.one('.compare-alignment');
  align.dispatchEvent(new Event('toggle'));
  align.one('input').change(17, 'input');
  root.one('select').change('timeline');
  assert.equal(root.one('.compare-card').style['--compare-shift-x'], '17%');
  assert.ok(root.one('.compare-card').querySelectorAll('span').some(node => node.textContent === 'Aligned'));
  root.one('.compare-playback').one('input').change(3, 'input');
  assert.equal(root.one('.compare-card').style['--compare-shift-x'], undefined, 'the baseline never moves');
  root.one('select').change('split');
  assert.equal(root.one('.compare-wetness').hidden, false, 'wet April is shown');
  against(root).change('jan');
  assert.equal(root.one('.compare-wetness').hidden, true);
  cleanup();
  const release = mountCompare(root, ctx);
  assert.match(root.one('.compare-alignment').one('summary').textContent, /^Adjusted/);
  release();
});

test('alignment survives a lock by photo ID and is forgotten on log out, page close or another journal', t => {
  const { root, ctx, journal, cleanup } = fixture(t, { sessionIds: ids, views: ['crown'] });
  ctx.vault = { journalId: 'first' };
  cleanup();
  let release = mountCompare(root, ctx);
  const summary = () => root.one('.compare-alignment').one('summary').textContent;
  const reopen = () => { release(); release = mountCompare(root, ctx); };
  const align = () => {
    root.one('.compare-alignment').dispatchEvent(new Event('toggle'));
    root.one('.compare-alignment').one('input').change(17, 'input');
    reopen();
    assert.match(summary(), /^Adjusted/);
  };
  align();
  // Unlocking decrypts new image objects under the same photo IDs.
  for (const session of journal.sessions) session.photos.crown.blob = photo(session.id).blob;
  const reader = ctx.get;
  ctx.get = () => reader();
  reopen();
  assert.match(summary(), /^Adjusted/);
  forgetAlignments();
  reopen();
  assert.match(summary(), /^Not lined up/);
  align();
  ctx.vault = { journalId: 'second' };
  reopen();
  assert.match(summary(), /^Not lined up/);
  ctx.vault = { journalId: 'first' };
  reopen();
  assert.match(summary(), /^Not lined up/, 'the first journal was forgotten');
  release();
});

test('saved evidence has no history shortcuts or review actions and uses the archived source', t => {
  const { root } = fixture(t, { sessionIds: ids, views: [custom], photoIds: ['archived', 'jul-custom'] });
  assert.equal(root.button('Previous'), undefined);
  assert.equal(root.button('Ask AI'), undefined);
  assert.equal(root.button('Ask in chat'), undefined);
  assert.equal(root.querySelectorAll('img').length, 2);
  assert.ok(root.querySelectorAll('img').some(img => img.alt.endsWith('Dec 23, 2025')));
  assert.ok(root.querySelectorAll('span').some(item => item.textContent === 'Earlier photo version'));
});

test('a concurrent pin survives and a failed pin restores the last displayed selection', async t => {
  const { root, journal, notices, navigation, ctx } = fixture(t);
  const labels = [];
  ctx.counts = { record: (...args) => labels.push(args) };
  journal.prefs.baseline = 'apr';
  const baseline = root.querySelectorAll('select')[1];
  baseline.change('jan');
  assert.ok(root.button('AI review').disabled);
  assert.ok(root.button('Ask in chat').disabled);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(journal.prefs.baseline, 'apr');
  assert.equal(baseline.value, 'jul');
  assert.ok(notices[0].includes('Refresh Compare'));
  assert.deepEqual(labels, []);
  assert.deepEqual(navigation, []);
});

test('changing the baseline saves only an explicit pin and updates the AI reference', async t => {
  const { root, journal, navigation, ctx } = fixture(t);
  const labels = [];
  ctx.counts = { record: (...args) => labels.push(args) };
  root.querySelectorAll('select')[1].change('jan');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(journal.prefs.baseline, 'jan');
  assert.deepEqual(labels, [['feature_used']]);
  root.button('Ask AI').click();
  root.button('AI review').click();
  assert.deepEqual(navigation, [['ai', { sessionIds: ids, views: [custom], baselineId: 'jan' }]]);
});

test('a filtered finding preserves P3 and P4 including the archived photo', t => {
  const { root } = fixture(t, { sessionIds: ids, views: [custom], photoIds: ['archived', 'jul-custom'],
    photoNumbers: { archived: 3, 'jul-custom': 4 } });
  assert.deepEqual(root.querySelectorAll('strong').map(node => node.textContent),
    ['P3 · Dec 23, 2025', 'P4 · Jul 8, 2026']);
  assert.equal(root.querySelectorAll('img').length, 2);
});

test('manual sources never acquire report numbers or report copy', t => {
  const { root } = fixture(t, { sessionIds: ['jan'], views: [custom], photoIds: ['jan-custom'] });
  assert.deepEqual(root.querySelectorAll('strong').map(node => node.textContent), ['Jan 8, 2026']);
  assert.equal(root.querySelectorAll('p').some(node => /report|request/.test(node.textContent)), false);
});

// Opens the page of all selected dates, below the picture.
async function openReport(root) {
  root.button('Share').click();
  await flush();
  const report = root.one('.compare-report');
  report.open = true;
  report.dispatchEvent(new Event('toggle'));
  return report;
}
const savePage = report => report.querySelectorAll('button').at(-1);
function setPhotos(report, on) {
  const include = report.one('input');
  include.checked = on;
  include.change('on');
}

const flush = () => new Promise(resolve => setImmediate(resolve));

function reportFixture(t, options, setup) {
  const app = fixture(t, options, setup);
  const downloads = [];
  const inputs = [];
  const copies = [];
  const previous = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async blob => {
    inputs.push(await blob.text());
    return { width: 1600, height: 1200, close() {} };
  };
  t.after(() => {
    if (previous) globalThis.createImageBitmap = previous;
    else delete globalThis.createImageBitmap;
  });
  const create = document.createElement;
  document.createElement = tag => {
    const node = create(tag);
    if (tag === 'canvas') {
      node.getContext = () => new Proxy({}, { get: (target, key) => target[key] ?? (() => {}) });
      node.toBlob = done => done(new Blob(['picture'], { type: 'image/jpeg' }));
      node.toDataURL = type => {
        assert.equal(type, 'image/jpeg');
        assert.deepEqual([node.width, node.height], [800, 600]);
        const url = 'data:image/jpeg;base64,' + btoa('copy-' + copies.length);
        copies.push(url);
        return url;
      };
    }
    if (tag === 'img') node.decode = async () => {};
    if (tag === 'a') node.click = () => downloads.push(node.href);
    return node;
  };
  const blobs = new Map();
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = 'blob:test-' + blobs.size;
    blobs.set(url, blob);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', url => blobs.delete(url));
  return { ...app, downloads, inputs, copies, blobs };
}

test('Share opens the picture, and nothing is saved before a tap', async t => {
  const { root, downloads, blobs } = reportFixture(t);
  root.button('Share').click();
  await flush();
  const dialog = root.one('dialog');
  assert.equal(dialog.one('.primary').textContent, 'Save picture');
  assert.match(dialog.one('.compare-picture').one('img').alt, /Jan 8, 2026 and Jul 8, 2026/);
  assert.ok(dialog.querySelectorAll('p').some(node => /password does not protect it/.test(node.textContent)));
  assert.doesNotMatch(dialog.one('.compare-report').outerHTML, /<img/);
  assert.equal(dialog.button('Share picture…').hidden, true, 'no share sheet here');
  assert.deepEqual(downloads, []);
  dialog.one('.primary').click();
  await flush();
  assert.equal(blobs.get(downloads[0]).type, 'image/jpeg');
  dialog.button('Close').click();
  assert.equal(blobs.size, 0);
});

test('a picture can be handed to the share sheet, and cancelling says so', async t => {
  const shared = [];
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: ({ files }) => files[0].type === 'image/jpeg',
    share: async data => {
      shared.push(data);
      if (shared.length > 1) throw new DOMException('', 'AbortError');
    },
  } });
  t.after(() => Object.defineProperty(globalThis, 'navigator', prior));
  const { root, downloads } = reportFixture(t);
  root.button('Share').click();
  await flush();
  const dialog = root.one('dialog');
  const status = dialog.querySelectorAll('p').find(node => node.role === 'status');
  const share = dialog.button('Share picture…');
  assert.equal(share.hidden, false);
  assert.deepEqual(shared, []);
  share.click();
  await flush();
  assert.deepEqual(Object.keys(shared[0]), ['files']);
  assert.equal(shared[0].files[0].name, 'Hair-Stills-2026-01-08-2026-07-08.jpg');
  share.click();
  await flush();
  assert.equal(status.textContent, 'Not shared.');
  assert.equal(share.disabled, false);
  assert.deepEqual(downloads, []);
});

test('the page without photos keeps the gap, pin and no identifiers', async t => {
  const { root, downloads, blobs, journal } = reportFixture(t);
  journal.sessions[0].notes = 'private-text';
  const report = await openReport(root);
  setPhotos(report, false);
  await flush();
  assert.deepEqual(downloads, []);
  assert.equal(savePage(report).textContent, 'Save page without photos');
  assert.deepEqual(report.querySelectorAll('figcaption').map(node => node.textContent), [
    'Jan 8, 2026 · Dry', 'Apr 9, 2026 · Wet · No photo', 'Jul 8, 2026 · Starting photo · Dry',
  ]);
  const preview = report.one('article').outerHTML;
  savePage(report).click();
  await flush();
  const html = await blobs.get(downloads[0]).text();
  assert.ok(html.includes(preview));
  assert.match(html, /Custom angle 1/);
  assert.doesNotMatch(html, /jan-custom|11111111|private-text|Crown|<script|<img|blob:|https?:/);
});

test('the page re-encodes only cited versions, with original report numbers and dates', async t => {
  const { root, downloads, copies, blobs, inputs } = reportFixture(t, {
    sessionIds: ['jul', 'jan'], views: [custom], photoIds: ['archived', 'jul-custom'],
    photoNumbers: { archived: 3, 'jul-custom': 4 },
  });
  const report = await openReport(root);
  inputs.length = 0;
  assert.ok(savePage(report).disabled);
  await flush();
  assert.deepEqual(new Set(inputs), new Set(['archived', 'jul-custom']));
  assert.deepEqual(report.querySelectorAll('img').map(img => img.src), copies);
  assert.equal(savePage(report).textContent, 'Save page with photos');
  assert.deepEqual(downloads, []);
  savePage(report).click();
  await flush();
  const html = await blobs.get(downloads[0]).text();
  assert.match(html, /Dec 23, 2025 · Damp · P3 · Earlier photo version/);
  assert.match(html, /Jul 8, 2026 · Starting photo · Dry · P4/);
  assert.doesNotMatch(html, /Jan 8|Apr 9|archived|jul-custom|Crown/);
  for (const copy of copies) assert.ok(html.includes(copy));
});

test('a changed gap blocks saving even while confirming the current vault', async t => {
  const { root, downloads, ctx, journal } = reportFixture(t);
  const gate = Promise.withResolvers();
  ctx.assertCurrent = () => gate.promise;
  root.button('Share').click();
  await flush();
  const dialog = root.one('dialog');
  dialog.one('.primary').click();
  journal.sessions[1] = { ...journal.sessions[1], photos: { [custom]: photo('added') } };
  gate.resolve();
  await flush();
  assert.deepEqual(downloads, []);
  assert.equal(dialog.one('img'), undefined);
  assert.ok(dialog.one('.primary').disabled);
});

test('closing cancels a pending save and supports a fresh one', async t => {
  const { root, ctx, downloads, controller } = reportFixture(t);
  const gate = Promise.withResolvers();
  ctx.assertCurrent = () => gate.promise;
  root.button('Share').click();
  await flush();
  root.one('dialog').one('.primary').click();
  root.button('Close').click();
  gate.resolve();
  await flush();
  assert.deepEqual(downloads, []);
  root.button('Share').click();
  await flush();
  root.one('dialog').one('.primary').click();
  controller.abort();
  await flush();
  assert.deepEqual(downloads, []);
});

test('unchecking photos discards a late bitmap and saves only the new preview', async t => {
  const { root, downloads, blobs } = reportFixture(t);
  const report = await openReport(root);
  const gate = Promise.withResolvers();
  let released = false;
  globalThis.createImageBitmap = () => gate.promise;
  setPhotos(report, true);
  setPhotos(report, false);
  gate.resolve({ close() { released = true; } });
  await flush();
  assert.ok(released);
  savePage(report).click();
  await flush();
  assert.doesNotMatch(await blobs.get(downloads[0]).text(), /<img|data:image/);
});

test('a decode failure cannot save a partial file and leaving photos out still works', async t => {
  const { root, downloads } = reportFixture(t);
  globalThis.createImageBitmap = async () => { throw Error('private decode details'); };
  const report = await openReport(root);
  await flush();
  assert.equal(report.one('article'), undefined);
  assert.ok(savePage(report).disabled);
  assert.ok(root.one('dialog').one('.primary').disabled);
  assert.doesNotMatch(root.one('dialog').outerHTML, /private decode details/);
  setPhotos(report, false);
  await flush();
  assert.ok(report.one('article'));
  assert.equal(savePage(report).disabled, false);
  assert.deepEqual(downloads, []);
});

for (const [name, change] of [
  ['renamed angle', journal => { journal.prefs.custom[0].label = 'Right detail'; }],
  ['new same-ID Blob', journal => { journal.sessions[0].photos[custom].blob = photo('jan-custom').blob; }],
  ['renumbered date', journal => {
    journal.sessions.push({ ...journal.sessions[0], id: 'earlier', created: -1, photos: { crown: photo('earlier') } });
  }],
]) {
  test('Compare rejects a ' + name + ' before AI, chat and export', t => {
    const { root, journal, notices, navigation } = fixture(t);
    change(journal);
    root.button('Ask AI').click();
    root.button('AI review').click();
    root.button('Ask in chat').click();
    root.button('Share').click();
    assert.equal(root.one('dialog'), undefined);
    assert.deepEqual(navigation, []);
    assert.equal(notices.length, 3);
    assert.ok(notices.every(message => message.includes('Refresh')));
  });
}

test('an unselected replacement leaves selected photos and labels available', t => {
  const { root, journal, navigation } = fixture(t);
  journal.sessions[0].photos.crown.blob = photo('replacement').blob;
  root.button('Ask AI').click();
  root.button('Ask in chat').click();
  assert.deepEqual(navigation, [['chat', { sessionIds: ids, views: [custom] }]]);
});

test('a changed same-ID archived Blob blocks export even after a successful preview', async t => {
  const { root, journal, downloads } = reportFixture(t, {
    sessionIds: ['jan'], views: [custom], photoIds: ['archived'], photoNumbers: { archived: 3 },
  });
  const report = await openReport(root);
  await flush();
  assert.ok(root.one('article'));
  journal.sessions[0].history[0].photo.blob = photo('archived').blob;
  savePage(report).click();
  await flush();
  assert.deepEqual(downloads, []);
  assert.equal(root.one('article'), undefined);
  assert.ok(savePage(report).disabled);
});

test('a rendered label change blocks export even when the selected raw name did not change', async t => {
  const { root, journal, downloads } = reportFixture(t);
  const report = await openReport(root);
  await flush();
  assert.ok(root.one('article'));
  journal.prefs.custom.unshift({ id: 'custom-22222222-2222-4222-8222-222222222222', label: 'Crown' });
  savePage(report).click();
  await flush();
  assert.deepEqual(downloads, []);
  assert.equal(root.one('article'), undefined);
});

test('stacked photos put the older one first and keep the selected baseline, and shows a shared condition once', t => {
  const { root, navigation } = fixture(t, { sessionIds: ['jan','jul'], views: [custom] });
  root.one('select').change('stacked');
  const pair = root.one('.compare-stacked');
  assert.equal(pair.querySelectorAll('img').length, 2);
  assert.match(pair.one('img').alt, /Jan 8, 2026/);
  assert.equal(root.one('.compare-angle-title').one('.hint').textContent, 'Dry');
  assert.equal(pair.one('.compare-caption').one('.hint'), undefined);
  root.button('AI review').click();
  assert.deepEqual(navigation, [['ai', {sessionIds: ['jan','jul'], views: [custom], baselineId:'jul'}]]);
})

test('stacked photos retain a missing photo and per-date conditions for mixed selections', t => {
  const { root } = fixture(t);
  root.one('select').change('stacked');
  assert.equal(root.querySelectorAll('.compare-stacked').length, 2);
  assert.equal(root.one('.compare-missing').textContent, 'No photo for this angle');
  assert.equal(root.one('.compare-angle-title').one('.hint'), undefined);
  assert.deepEqual(root.querySelectorAll('.compare-caption').map(c => c.one('.hint').textContent),
    ['Dry', 'Dry', 'Wet', 'Dry']);
  root.one('select').change('pairs');
  assert.equal(root.querySelectorAll('.compare-stacked').length, 0);
  assert.equal(root.querySelectorAll('.compare-pair').length, 2);
})

test('zoom keeps movement within the photo and returns to the full photo without reopening it', t => {
  const { root } = fixture(t);
  const bar = root.one('.zoom-bar');
  const results = root.one('.compare-results');
  const original = root.one('img');
  const press = key => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key });
    Object.defineProperty(event, 'target', { value: { tagName: 'BUTTON' } });
    root.one('.compare-viewer').dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(press('ArrowRight'), false);
  assert.ok(bar.button('Full photo').hidden);
  for (let i = 0; i < 9; i++) bar.button('+').click();
  assert.equal(results.style['--zoom'], '5');
  assert.equal(bar.button('+')['aria-disabled'], 'true');
  for (let i = 0; i < 9; i++) press('ArrowRight');
  assert.equal(results.style['--zoom-x'], '-200%');
  bar.button('−').click();
  assert.ok(parseFloat(results.style['--zoom-x']) > -120);
  bar.button('Full photo').click();
  assert.deepEqual([results.style['--zoom'], results.style['--zoom-x']], ['1', '0%']);
  assert.equal(document.activeElement, bar.button('+'));
  assert.equal(root.one('img'), original);
});

test('a broken split shows both dated slots, offers a retry and keeps the adjustment for that pair', t => {
  const { root } = fixture(t, { sessionIds: ['jan', 'jul'], views: [custom] });
  root.one('select').change('split');
  const alignment = root.one('.compare-alignment');
  alignment.dispatchEvent(new Event('toggle'));
  alignment.one('input').change(-12, 'input');
  const stage = root.one('.compare-split-stage');
  const [baseline, other] = stage.querySelectorAll('img');
  baseline.dispatchEvent(new Event('error'));
  assert.equal(root.one('.compare-split-stage'), undefined);
  assert.equal(root.one('.compare-alignment'), undefined);
  assert.ok(root.one('.compare-missing'));
  assert.deepEqual(root.querySelectorAll('.compare-caption').map(node => node.one('strong').textContent),
    ['Jan 8, 2026', 'Jul 8, 2026']);
  assert.deepEqual(root.querySelectorAll('img').map(img => img.alt), [other.alt]);
  assert.equal(root.one('.compare-split-divider'), undefined);
  // An event from the retired overlay cannot break the remaining frame.
  other.dispatchEvent(new Event('error'));
  assert.equal(root.querySelectorAll('img').length, 1);
  root.button('Retry').click();
  assert.equal(root.one('.compare-split-stage').children[1].style['--compare-shift-x'], '-12%');
  assert.equal(root.querySelectorAll('img').length, 2);
});

test('temporarily clearing angles or dates keeps the chosen mode and split position', t => {
  const { root } = fixture(t, { sessionIds: ['jan', 'jul'], views: [custom] });
  const mode = root.one('select');
  mode.change('split');
  for (const key of ['PageUp', 'PageUp', 'PageUp', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) pressDivider(root, key);
  assert.equal(root.one('.compare-split-divider')['aria-valuenow'], '77');
  const choices = root.one('.compare-view-choices');
  const angle = choices.querySelectorAll('input').find(input => input.dataset.view === custom);
  root.button('+').click();
  angle.checked = false;
  choices.dispatchEvent(new Event('change'));
  assert.ok(mode.hidden && root.button('Share').disabled);
  assert.equal(root.one('.compare-results').style['--zoom'], '1');
  angle.checked = true;
  choices.dispatchEvent(new Event('change'));
  assert.equal(mode.value, 'split');
  const date = root.one('.compare-date-choices').one('input');
  date.checked = false;
  date.change('off');
  assert.ok(mode.hidden);
  assert.equal(root.querySelectorAll('img').length, 1);
  date.checked = true;
  date.change('on');
  assert.equal(mode.value, 'split');
  assert.ok(root.one('.compare-split-stage'));
  assert.equal(root.one('.compare-results').style['--compare-split'], '77%');
});

test('a missing cited version cannot silently turn a saved comparison into a partial export', t => {
  const { root } = fixture(t, {
    sessionIds: ['jan', 'jul'], views: [custom], photoIds: ['missing-version', 'jul-custom'],
  });
  assert.ok(root.one('.compare-empty'));
  assert.ok(root.button('Back to Trends'));
  assert.equal(root.one('img'), undefined);
  assert.equal(root.button('Share'), undefined);
});

test('a changed pin blocks an export that would label the old reference as current', t => {
  const { root, journal, notices } = fixture(t);
  journal.prefs.baseline = 'jan';
  root.button('Share').click();
  assert.equal(root.one('dialog'), undefined);
  assert.match(notices.at(-1), /Refresh/);
});

test('same-day archived versions stay distinguishable in the picker, split, preview and private report', async t => {
  const { root, journal, downloads, blobs } = reportFixture(t, {
    sessionIds: ['jan'], views: [custom], photoIds: ['archived', 'second-copy'],
  }, journal => {
    const history = journal.sessions[0].history;
    history.push({ ...history[0], photo: photo('second-copy') });
  });
  const labels = ['Dec 23, 2025 · Source 1', 'Dec 23, 2025 · Source 2'];
  assert.deepEqual(root.one('.compare-date-choices').querySelectorAll('span').map(n => n.textContent), labels.toReversed());
  root.querySelectorAll('select')[1].change('jan/version/second-copy');
  root.one('select').change('split');
  assert.deepEqual(root.querySelectorAll('strong').map(n => n.textContent), labels);
  assert.equal(journal.prefs.baseline, 'jul');
  const report = await openReport(root);
  setPhotos(report, false);
  await flush();
  assert.deepEqual(root.one('article').querySelectorAll('figcaption').map(n => n.textContent), [
    labels[0] + ' · Damp · Earlier photo version', labels[1] + ' · Starting photo · Damp · Earlier photo version',
  ]);
  savePage(report).click();
  await flush();
  const html = await blobs.get(downloads[0]).text();
  for (const label of labels) assert.ok(html.includes(label));
  assert.doesNotMatch(html, /second-copy|archived|jan\/version|Crown|<img/);
});

test('download rechecks the visible photo choice after the journal check, even without a change event', async t => {
  const { root, downloads, ctx, blobs } = reportFixture(t);
  const gate = Promise.withResolvers();
  ctx.assertCurrent = () => gate.promise;
  const report = await openReport(root);
  await flush();
  assert.equal(report.querySelectorAll('img').length, 2);
  savePage(report).click();
  report.one('input').checked = false;
  gate.resolve();
  await flush();
  assert.deepEqual(downloads, []);
  assert.equal(report.querySelectorAll('img').length, 0);
  savePage(report).click();
  await flush();
  assert.doesNotMatch(await blobs.get(downloads[0]).text(), /<img|data:image/);
});

test('timeline pauses for zoom and for returning to the full photo', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { root } = fixture(t);
  root.one('select').change('timeline');
  const date = root.one('.compare-playback').one('input');
  root.button('Play').click();
  root.button('+').click();
  t.mock.timers.tick(1500);
  assert.equal(date.valueAsNumber, 1);
  root.button('Play').click();
  root.button('Full photo').click();
  t.mock.timers.tick(1500);
  assert.equal(date.valueAsNumber, 1);
  assert.ok(root.button('Play'));
});

test('a review detour restores the chosen dates, angle and paused timeline without retaining photo data', t => {
  const {root, ctx, cleanup} = fixture(t, {sessionIds: ids});
  const dates = root.one('.compare-date-choices').querySelectorAll('input');
  dates[0].checked = false;
  dates[0].change('off');
  const views = root.one('.compare-view-choices');
  for (const input of views.querySelectorAll('input')) input.checked = input.dataset.view === 'crown';
  views.change('custom');
  root.one('select').change('timeline');
  root.one('.compare-playback').one('input').change(2, 'input');
  const state = ctx.snapshot();
  assert.deepEqual(state.sessionIds, ['jan','apr']);
  assert.deepEqual(state.views, ['crown']);
  assert.equal(state.mode, 'timeline');
  cleanup();
  ctx.options = state;
  const release = mountCompare(root, ctx);
  assert.equal(root.one('select').value, 'timeline');
  assert.equal(root.one('.compare-playback').one('input')['aria-valuetext'], 'Apr 9, 2026');
  assert.equal(root.one('img').alt, 'Crown, Apr 9, 2026');
  assert.ok(root.button('Play'));
  assert.ok(root.button('Angles · 1'));
  release();
});

test('a changed journal does not silently restore a different photo or a surviving subset on return', t => {
  const {root, ctx, cleanup} = fixture(t);
  const state = ctx.snapshot();
  cleanup();
  ctx.options = {...state,revision:1};
  ctx.revision = 2;
  const release = mountCompare(root, ctx);
  assert.ok(root.button('Dates · 0'));
  assert.equal(root.one('img'), undefined);
  assert.ok(root.button('Share').disabled);
  assert.ok(root.querySelectorAll('p').some(n => /changed/.test(n.textContent)));
  release();
});

test('a saved source view never registers as an ordinary comparison to reopen', t => {
  const {ctx} = fixture(t, {sessionIds:ids,photoIds:['archived']});
  assert.equal(ctx.snapshot, undefined);
});

test('pinning a date that changed during sync cannot make a different visit the baseline', async t => {
  const { root, journal, notices } = fixture(t);
  journal.sessions[0].date = '2026-01-09';
  root.querySelectorAll('select')[1].change('jan');
  await flush();
  assert.equal(journal.prefs.baseline, 'jul');
  assert.match(notices.at(-1), /Refresh/);
});

test('manual sync refresh uses the live comparison and its old revision, never the original route', async t => {
  const { comparisonReturn } = await import('../src/journal-home.mjs');
  const { root, ctx, cleanup, journal } = fixture(t, {sessionIds: ['jan','jul']});
  const [jul,apr] = root.one('.compare-date-choices').querySelectorAll('input');
  jul.checked = false;
  jul.change('off');
  apr.checked = true;
  apr.change('on');
  const view = {page: 'compare', options: ctx.options, news: 3, snapshot: ctx.snapshot};
  const refresh = comparisonReturn(view);
  assert.deepEqual(refresh.sessionIds, ['jan','apr']);
  assert.equal(refresh.revision, 3);
  cleanup();
  journal.sessions.splice(1,1);
  ctx.options = refresh;
  ctx.revision = 4;
  const release = mountCompare(root, ctx);
  assert.ok(root.button('Dates · 0'));
  assert.ok(root.button('Share').disabled);
  assert.ok(root.button('Ask AI').disabled);
  assert.equal(root.one('img'), undefined);
  release();
  const evidence = {photoIds:['archived'],sessionIds:['jan']};
  assert.equal(comparisonReturn({page:'compare',options:evidence}),evidence);
});

test('opening Compare again resumes the last view until a check-in is added or another selection is chosen', t => {
  const { root, ctx, cleanup, journal } = fixture(t, { sessionIds: ['jan', 'apr'], views: ['crown'] });
  root.one('select').change('split');
  for (const key of ['End', 'PageDown', 'PageDown', 'PageDown', 'ArrowRight', 'ArrowRight']) pressDivider(root, key);
  root.one('select').change('stacked');
  root.button('+').click();
  cleanup();
  const reopen = options => {
    delete ctx.snapshot;
    ctx.options = options;
    return mountCompare(root, ctx);
  };
  let release = reopen({});
  assert.ok(root.button('Dates · 2') && root.button('Angles · 1'));
  assert.equal(root.one('select').value, 'stacked');
  assert.equal(root.one('.compare-results').style['--zoom'], '1.5');
  assert.equal(root.one('.compare-results').style['--compare-split'], '72%');
  release();
  release = reopen({ sessionIds: ids, views: [custom] });
  assert.ok(root.button('Dates · 3'));
  assert.equal(root.one('.compare-results').style['--zoom'], '1');
  release();
  journal.sessions.push({ ...journal.sessions[2], id: 'aug', date: '2026-08-08', photos: { crown: photo('aug') } });
  release = reopen({});
  assert.equal(root.one('select').value, 'pairs');
  assert.ok(root.querySelectorAll('img').some(img => /Aug 8/.test(img.alt)));
  release();
});
