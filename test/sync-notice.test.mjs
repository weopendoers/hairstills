import assert from 'node:assert/strict';
import test from 'node:test';
import { mountSyncNotice } from '../src/sync-notice.mjs';
import { emptyJournal } from '../src/shared.mjs';

function notice(state, options = {}) {
  const previous = globalThis.document;
  const make = () => ({ children: [], append(...items) { this.children.push(...items); }, setAttribute() {}, textContent: '' });
  globalThis.document = { createElement: make };
  try {
    const root = make();
    mountSyncNotice(root, { get: emptyJournal, signal: new AbortController().signal, review() {}, ...options,
      sync: { read: () => ({ result: { kind: 'synced' }, ...state }), subscribe: visit => visit() } });
    const [box] = root.children;
    return box.hidden ? null : [box.children[0], ...box.children[1].children].filter(item => !item.hidden).map(item => item.textContent);
  } finally { globalThis.document = previous; }
}

test('every page says when the newest changes are not backed up, but not for a short hiccup', () => {
  const said = ['Your newest changes are not backed up yet. They are safe on this device.', 'See why'];
  const error = { result: { kind: 'error' }, unsaved: true };
  assert.equal(notice(error), null);
  assert.deepEqual(notice({ ...error, stuck: true }), said);
  assert.equal(notice({ ...error, stuck: true, unsaved: false }), null);
  assert.deepEqual(notice({ result: { kind: 'reconnect' }, unsaved: true }), said);
  assert.equal(notice({ result: { kind: 'reconnect' }, unsaved: true }, { reconnecting: () => true }), null);
  assert.equal(notice({ ...error, stuck: true, stale: true }), null);
  // The Drive sync page explains it itself.
  assert.equal(notice({ ...error, stuck: true }, { review: null }), null);
});

test('restoring an empty copy says where the check-ins may be', () => {
  const [text] = notice({ notices: [{ kind: 'empty' }] });
  assert.match(text, /no check-ins.*other device.*Google account/);
});

test('a folder in Trash offers both ways out', () => {
  const [, ...labels] = notice({ result: { kind: 'trashed', text: 'In Trash.' } });
  assert.deepEqual(labels, ['Put it back', 'Use a new folder']);
});
