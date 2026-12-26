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

test('a folder that came back from Trash is news, not a question', () => {
  const [text, ...labels] = notice({ notices: [{ kind: 'restored' }] });
  assert.match(text, /was in your Google Drive Trash.*back in its place.*pause sync/);
  assert.deepEqual(labels, ['OK']);
});

test('one-time questions and offers come with two plain answers', () => {
  const synced = { result: { kind: 'synced' } };
  let [text, ...labels] = notice({ ...synced, asksPhotos: true });
  assert.match(text, /anyone who has access to your Drive/);
  assert.deepEqual(labels, ['Use ordinary pictures', 'Keep encrypted']);
  [text] = notice({ ...synced, asksPhotos: true, notices: [{ kind: 'empty' }] });
  assert.match(text, /no check-ins/);
  [text, ...labels] = notice({ ...synced, readable: true, inventory: { old: { count: 3, bytes: 5 * 1024 * 1024 } } });
  assert.match(text, /3 older encrypted copies.*5\.0 MB/);
  assert.deepEqual(labels, ['Move to Drive Trash', 'Keep']);
  assert.deepEqual(notice({ ...synced, readable: true, keepsOld: true, inventory: { old: { count: 3, bytes: 9 } } }), null);
  assert.equal(notice({ result: { kind: 'busy' }, asksPhotos: true }), null);
});
