import assert from 'node:assert/strict';
import test from 'node:test';
import { createJournalSync, mountGoogleStart, mountSync } from '../src/sync.mjs';
import { mountDrive } from '../src/drive.mjs';
import { initialBackup } from './fixtures/hair-stills-backups.mjs';
import { mockDrive } from './fixtures/photo-drive.mjs';
import { create, exists, restore, unlock } from '../src/vault.mjs';
import { sha256, createCloud, CloudError } from '../src/cloud.mjs';
import { emptyJournal, writer } from '../src/shared.mjs';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.events = new Map();
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
  }

  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }

  append(...elements) {
    for (const child of elements) {
      child.parent = this;
      this.children.push(child);
    }
  }

  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute() {}
  removeAttribute(attribute) { delete this[attribute]; }
  focus() {}
  scrollIntoView() {}
  closest() { return this.parent; }
  after(node) {
    node.remove();
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node);
    node.parent = this.parent;
  }
  addEventListener(event, handler) { this.events.set(event, handler); }
  remove() {
    this.parent.children = this.parent.children.filter(child => child !== this);
  }
}

const rootAndHead = () => ({ root: new Element('main'), head: new Element('head') });
const walk = element => [element, ...element.children.flatMap(walk)];
const visible = element => !element.hidden && (!element.parent || visible(element.parent));
const button = (root, title) => walk(root).find(element => element.tagName === 'button' &&
  element.textContent === title && visible(element));
const activate = async element => {
  assert.ok(element, 'action is visible');
  assert.equal(element.disabled, false);
  await (element.onclick ?? element.events.get('click'))();
};
const text = node => walk(node).map(element => element.textContent).join(' ');

function mockGlobal(t, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else delete globalThis[key];
  });
}

function fictionalPage(t, demo, { root, head }, assertCurrent = async () => {}) {
  mockGlobal(t, 'document', {
    head,
    createElement: tag => new Element(tag),
    createTextNode: value => Object.assign(new Element('#text'), { textContent: value }),
  });
  const journal = emptyJournal();
  journal.sessions = ['2026-10-13', '2026-10-14'].map((date, idx) => ({
    date, id: '00000000-0000-4000-8000-00000000000' + (idx + 1),
    photos: {
      crown: {
        id: '00000000-0000-4000-8000-000000000003',
        blob: new Blob([date], { type: 'image/jpeg' }),
      },
    },
  }));
  const controller = new AbortController();
  const cleanup = mountDrive(root, { get: () => journal, demo, signal: controller.signal, assertCurrent, externalScript() {} });
  t.after(cleanup);
  return controller;
}

test('demo previews the latest date, supports adding dates and ZIP, and cannot invoke cloud or folder actions', async t => {
  const page = rootAndHead();
  let externalCalls = 0;
  const external = () => { externalCalls += 1; };
  mockGlobal(t, 'fetch', external);
  mockGlobal(t, 'showDirectoryPicker', external);
  const signal = fictionalPage(t, true, page);
  const { root, head } = page;
  const images = () => walk(root).filter(element => element.tagName === 'img');
  assert.deepEqual(images().map(image => image.alt), ['Crown on 2026-10-14']);
  const older = walk(root).filter(element => element.type === 'checkbox').find(input => !input.checked);
  older.checked = true;
  older.events.get('change')();
  assert.deepEqual(images().map(image => image.alt), ['Crown on 2026-10-14', 'Crown on 2026-10-13']);
  assert.equal(button(root, 'Copy to a folder…'), undefined);
  assert.equal(button(root, 'Enable Google sign-in'), undefined);
  assert.equal(button(root, 'Upload 2 photos'), undefined);

  await activate(button(root, 'Prepare ZIP'));
  let archive;
  t.mock.method(document, 'createElement', tag => {
    const element = new Element(tag);
    element.click = () => { archive = element; };
    return element;
  });
  await activate(button(root, 'Download ZIP'));
  assert.ok(archive.href.startsWith('blob:'));
  assert.equal(archive.download, 'Hair-Stills-photos.zip');
  assert.equal(head.children.length, 0);
  assert.equal(externalCalls, 0);
  signal.abort();
  assert.deepEqual(root.children, []);
});

test('a change in another tab blocks preparation and download of an old ZIP', async t => {
  const page = rootAndHead();
  let stale = true, checks = 0;
  fictionalPage(t, false, page, async () => {
    checks++;
    if (stale) throw Error('stale');
  });
  await activate(button(page.root, 'Prepare ZIP'));
  assert.equal(button(page.root, 'Download ZIP'), undefined);
  stale = false;
  await activate(button(page.root, 'Prepare ZIP'));
  stale = true;
  await activate(button(page.root, 'Download ZIP'));
  assert.equal(checks, 4);
  assert.match(text(page.root), /Could not finish/);
});

test('connecting a verified account only reads metadata until a separate upload action', async t => {
  const page = rootAndHead();
  const { root, head } = page;
  const requests = [];
  const calls = [];
  mockGlobal(t, 'fetch', async url => {
    requests.push(String(url));
    return Response.json({files:[]});
  });
  const controller = new AbortController();
  const signal = controller.signal;
  const journal = emptyJournal();
  const drive = {};
  mockGlobal(t, 'document', {head, createElement: tag => new Element(tag)});
  const open = () => mountSync(root, {
    get: () => journal, options: {}, drive, signal, demo: false, async assertCurrent() {},
  }, {
    client: '123-test.apps.googleusercontent.com',
    authorize: async (id, pending, slot) => { calls.push([id, slot]) },
  });
  const leaveForGoogle = open();
  assert.equal(head.children.length, 0);
  assert.equal(requests.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(button(root, 'Upload 1 photo'), undefined);

  assert.equal(walk(root).some(el=>el.type==='text'),false);
  await activate(button(root, 'Connect Google Drive'));
  assert.deepEqual(calls,[['123-test.apps.googleusercontent.com','browser']]);
  assert.equal(requests.length, 0);
  leaveForGoogle();
  drive.connection = fictionalAccount();
  t.after(open());
  await t.waitFor(() => assert.equal(requests.length, 1));
  assert.match(requests[0], /files[?]/);
  assert.ok(requests.every(url=>!url.includes('upload') && !url.includes('alt=media')));
  assert.match(text(root), /fictional@example[.]invalid/);
  await activate(button(root, 'Disconnect'));
  assert.equal(drive.connection, null);
  assert.doesNotMatch(text(root), /fictional@example[.]invalid/);
  assert.equal(button(root, 'Upload 1 photo'), undefined);
});

test('Google onboarding creates or restores a linked journal with consent in the password form', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const account = { email: 'fictional@example.invalid', accountId: 'permission-id',
    token: 'fictional-token', expires: Date.now() + 10000 };
  const vault = { journal: emptyJournal(), ...await backupIdentity(initialBackup), close() {} };
  const version = { id: 'fixture-version', journalId: vault.journalId, revision: vault.revision, parents: [],
    created: Date.UTC(2026, 11, 2) };
  for (const fresh of [true, false]) {
    const pending = new AbortController();
    let opened, optIn, providerCalls = 0;
    const done = new Promise(resolve => { opened = resolve; });
    const api = {
      async checkFolder() { assert.ok(fresh); return { id: 'publisher' }; },
      async claimSetup() { return []; },
      async listJournals() { return fresh ? [] : [version]; },
      async downloadJournal(row) {
        assert.equal(row.id, version.id);
        return initialBackup;
      },
    };
    const cleanup = mountGoogleStart(root, {
      signal: pending.signal, client: 'fictional-client', onBack() {},
      authorize: async () => { providerCalls++; return account; },
      connect: token => { assert.equal(token, account.token); return api; },
      getCheckpoint: id => {
        assert.equal(id, vault.journalId);
        return { read: async () => null, write: async (_, value) => { optIn = value; } };
      },
      offerCounts: () => true,
      async createVault(password, journal, connected, skipCounts) {
        assert.equal(skipCounts, true);
        assert.equal(connected, account);
        assert.deepEqual(journal, emptyJournal());
        assert.ok(fresh);
        assert.equal(password, 'fictional password');
        return vault;
      },
      async restoreVault(blob, password, connected) {
        assert.equal(connected, account);
        assert.ok(!fresh);
        assert.equal(password, 'fictional password');
        assert.equal(blob, initialBackup);
        return vault;
      },
      onOpen: (...args) => opened(args),
    });
    assert.equal(providerCalls, 0);
    await activate(button(root, 'Choose Google account'));
    await new Promise(setImmediate);
    assert.match(text(root), /fictional@example\.invalid/);
    // People know what others can see before they choose a password.
    assert.match(text(root), fresh ? /ordinary pictures.*anyone who has access to your Drive.*date and angle.*smaller encrypted versions.*Password.*Create and sync journal/s : /Restoring also turns on sync/);
    assert.ok(button(root, fresh ? 'Create and sync journal' : 'Restore and sync journal'));
    const skip = walk(root).find(field => field.id === 'skip-counts');
    assert.equal(Boolean(skip), fresh);
    if (skip) skip.checked = true;
    for (const input of walk(root).filter(element => element.type === 'password')) input.value = 'fictional password';
    walk(root).find(element => element.tagName === 'form').onsubmit({ preventDefault() {} });
    assert.deepEqual(await done, [vault, account]);
    assert.equal(optIn.enabled, true);
    assert.equal(optIn.readable, fresh ? true : undefined);
    assert.equal(optIn.publisherId, fresh ? 'publisher' : undefined);
    assert.equal(optIn.head, fresh ? null : version.id);
    assert.equal(optIn.accountId, account.accountId);
    assert.ok(!JSON.stringify(optIn).includes(account.token));
    cleanup();
  }
});

test('replacing a full photo requires a per-photo confirmation with cross-device and backup disclosure', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const journal = emptyJournal();
  const photo = { id: 'fictional-photo', blob: new Blob(['fictional'], { type: 'image/jpeg' }) };
  const session = { id: 'fictional-session', date: '2026-11-10', created: Date.UTC(2026, 10, 10),
    condition: 'dry', notes: '', photos: { front: photo } };
  journal.sessions.push(session);
  const row = { photoId: photo.id, sessionId: session.id, date: session.date, created: session.created,
    viewId: 'front', size: photo.blob.size, sha256: await sha256(photo.blob), edge: 2000, fileId: 'fictional-file' };
  const controller = new AbortController();
  const drive = { connection: { token: 'fictional-token', expires: Date.now() + 60_000, email: 'fictional@example.invalid' } };
  const cleanup = mountSync(root, {
    drive, get: () => journal, options: {}, signal: controller.signal, async assertCurrent() {},
  }, { client: 'fictional-client', connect: () => ({ list: async () => [row] }) });
  t.after(cleanup);
  await t.waitFor(() => assert.ok(button(root, 'Keep a smaller version here')));
  const action = button(root, 'Keep a smaller version here');
  assert.ok(action);
  assert.equal(action.parent.tagName, 'details');
  assert.match(text(action.parent), /linked devices when they sync, including if you enable sync later/);
  assert.match(text(action.parent), /New backups there will contain it/);
  assert.ok(walk(root).some(element => element.tagName === 'summary' &&
    element.textContent === 'Keep smaller versions here'));
});

async function backupIdentity(blob) {
  const header = Buffer.from(await blob.slice(0, 60).arrayBuffer());
  return { journalId: header.subarray(8, 24).toString('hex'), revision: header.subarray(24).toString() };
}

// Simulate only the IndexedDB calls made by the vault and Drive checkpoints.
// Each device has isolated stores and commits a transaction as a unit.
function device() {
  const databases = new Map();
  return {
    open(name) {
      const request = {};
      queueMicrotask(() => {
        const fresh = !databases.has(name);
        if (fresh) databases.set(name, new Map());
        request.result = {
          close() {},
          createObjectStore: key => databases.get(name).set(key, new Map()),
          transaction() {
            const tasks = [];
            let snapshot, aborted = false;
            const tx = {
              abort() { aborted = true; },
              objectStore(key) {
                function schedule(action) {
                  const result = {};
                  tasks.push(() => {
                    result.result = structuredClone(action(snapshot.get(key)));
                    result.onsuccess?.();
                  });
                  return result;
                }
                return {
                  get: id => schedule(store => store.get(id)),
                  getAll: () => schedule(store => [...store.values()]),
                  count: () => schedule(store => store.size),
                  delete: id => schedule(store => store.delete(id)),
                  add: value => schedule(store => { store.set(value.key, structuredClone(value)); }),
                  put: (value, id) => schedule(store => { store.set(id, structuredClone(value)); }),
                };
              },
            };
            queueMicrotask(() => {
              snapshot = structuredClone(databases.get(name));
              for (const task of tasks) {
                if (aborted) break;
                task();
              }
              if (aborted) return tx.onabort();
              databases.set(name, snapshot);
              tx.oncomplete();
            });
            return tx;
          },
        };
        if (fresh) request.onupgradeneeded();
        request.onsuccess();
      });
      return request;
    },
  };
}

const fictionalAccount = () => ({
  email: 'fictional@example.invalid', accountId: 'fictional-account',
  token: 'fictional-token', expires: Date.now() + 60000,
});
const makeSession = () => ({
  id: crypto.randomUUID(), date: '2026-10-14', created: Date.parse('2026-10-14T23:59:59-04:00'),
  notes: 'Fictional check-in', condition: 'dry',
  photos: { crown: { id: crypto.randomUUID(), blob: new Blob(['fictional crown'], { type: 'image/jpeg' }) } },
});
const submit = root => walk(root).find(el => el.tagName === 'form').onsubmit({ preventDefault() {} });

test('Google sign-in starts in the button gesture and a saved slot bypasses Drive discovery', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  let authorized = false, handled = false;
  const account = fictionalAccount();
  const cleanup = mountGoogleStart(root, {
    client: 'fictional', signal: new AbortController().signal, autoStart: true,
    authorize() { authorized = true; return account; },
    async onAccount(value, signal) {
      assert.equal(value, account);
      signal.throwIfAborted();
      handled = true;
      return true;
    },
    connect: () => assert.fail('should open the existing slot'),
  });
  t.after(cleanup);
  assert.equal(authorized, true);
  await new Promise(setImmediate);
  assert.ok(handled);
  assert.doesNotMatch(text(root), /Could not open/);
});

test('a new Google journal offers a single password form with sync consent and retry', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const account = fictionalAccount();
  let attempts = 0, opened = false, consent, looks = 0;
  const cleanup = mountGoogleStart(root, {
    client: 'fictional', signal: new AbortController().signal, authorize: async () => account,
    connect: () => ({
      async listJournals() { return []; },
      async checkFolder(...known) {
        assert.deepEqual(known, []);
        if (++looks === 1) throw new CloudError('REQUEST_FAILED', 'Google Drive took too long.');
        return { id: 'publisher' };
      },
      async claimSetup() { return []; },
    }),
    async createVault(secret, journal, owner) {
      assert.equal(owner, account);
      assert.equal(secret, 'fictional secret');
      if (++attempts === 1) throw Error('simulated failure');
      return { journal, journalId: 'fictional-journal', close() {} };
    },
    getCheckpoint: () => ({ read: async () => null, write: async (_, next) => { consent = next; } }),
    onOpen: (vault, owner) => { opened = owner; },
  });
  t.after(cleanup);
  await activate(button(root, 'Choose Google account'));
  assert.match(text(root), /ordinary pictures/);
  assert.match(text(root), /OpenDoers \/ Hair Stills in My Drive/);
  assert.ok(button(root, 'Create and sync journal'));
  assert.equal(attempts, 0);
  assert.equal(walk(root).filter(el => el.tagName === 'form').length, 1);
  const fields = walk(root).filter(el => el.type === 'password');
  assert.equal(fields.length, 2);
  fields[0].value = 'fictional secret';
  fields[1].value = 'fictional typo';
  await submit(root);
  assert.equal(attempts, 0);
  fields[1].value = fields[0].value;
  await submit(root);
  assert.equal(attempts, 0);
  assert.equal(consent, undefined);
  assert.match(text(root), /took too long/);
  assert.doesNotMatch(text(root), /Check your storage/);
  assert.equal(fields[1].value, 'fictional secret');
  // Nobody has to say anything about folders.
  assert.equal(walk(root).filter(el => el.type === 'checkbox').length, 0);
  await submit(root);
  assert.equal(attempts, 1);
  assert.equal(opened, false);
  assert.equal(consent, undefined);
  await submit(root);
  assert.equal(opened, account);
  assert.equal(consent.enabled, true);
  assert.equal(consent.accountId, account.accountId);
});

test('two devices that start a journal at the same moment end up with one', async t => {
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  for (const appears of [true, false]) {
    const { root } = rootAndHead();
    const file = { id: 'first', journalId: 'other-journal', revision: 'fictional-revision', parents: [], created: Date.now() };
    const files = [], claims = [];
    let looks = 0, created = 0;
    const cleanup = mountGoogleStart(root, {
      client: 'fictional', signal: new AbortController().signal, authorize: async () => fictionalAccount(), setupPause: 1,
      connect: () => ({
        async listJournals() {
          if (claims.length && ++looks === 3 && appears) files.push(file);
          return [...files];
        },
        async checkFolder() { return { id: 'publisher' }; },
        // The mark of the other device is there until this one has waited.
        async claimSetup(id, ignored) { claims.push(ignored); return ignored.includes('setup-other') ? [] : ['setup-other']; },
      }),
      async createVault(secret, journal) { created++; return { journal, journalId: 'fictional-journal', close() {} }; },
      getCheckpoint: () => ({ read: async () => null, write: async () => {} }),
      onOpen() {},
    });
    await activate(button(root, 'Choose Google account'));
    for (const field of walk(root).filter(el => el.type === 'password')) field.value = 'fictional secret';
    await submit(root);
    await t.waitFor(() => appears ? assert.match(text(root), /other device just started this journal/) : assert.equal(created, 1));
    assert.equal(created, appears ? 0 : 1);
    if (appears) assert.ok(button(root, 'Restore and sync journal'));
    assert.deepEqual(claims, appears ? [[]] : [[], ['setup-other']]);
    cleanup();
  }
});

test('unreadable ancestry leaves healthy journals usable and allows only verified local snapshot recovery', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  mockGlobal(t, 'indexedDB', device());
  const pass = 'Fictional sample only';
  const journal = emptyJournal();
  journal.sessions = [makeSession(), makeSession(), makeSession()];
  journal.sessions[0].observations = [{ metric: '12', value: 0, view: '' }];
  const source = await create(pass, journal);
  journal.sessions.pop();
  journal.sessions[1].notes = 'Fictional edit';
  await source.save(journal);
  const backup = await source.backup();
  const snapshot = { ...await backupIdentity(backup), id: 'snapshot', parents: ['missing'], created: 1 };
  const healthy = { ...await backupIdentity(initialBackup), id: 'healthy', parents: [], created: 2 };
  source.close();
  globalThis.indexedDB = device();
  let selected, opened, data = initialBackup, checkpoint = { enabled: true }, writes = 0;
  const api = {
    listJournals: async () => [snapshot, healthy],
    journalFile: async () => { throw Object.assign(new Error('Fictional damage'), { code: 'JOURNAL_REMOTE' }); },
    downloadJournal: async item => { selected = item; return data; },
  };
  const cleanup = mountGoogleStart(root, {
    client: 'fictional', signal: new AbortController().signal, authorize: async () => fictionalAccount(),
    connect: () => api, getCheckpoint: () => ({
      read: async () => checkpoint, write: async () => { writes++; },
    }),
    onOpen: (...args) => { opened = args; },
  });
  t.after(cleanup);
  await activate(button(root, 'Choose Google account'));
  assert.ok(button(root, 'Restore and sync journal'));
  assert.equal(walk(root).find(node => node.tagName === 'select').value, healthy.id);
  await activate(button(root, 'Recover a local copy'));
  assert.ok(button(root, 'Verify and save locally'));
  assert.match(text(root), /Sync stays off/);
  assert.equal(button(root, 'Restore and sync journal'), undefined);
  const input = walk(root).find(el => el.type === 'password');
  input.value = pass;
  await submit(root);
  assert.match(text(root), /separate browser profile/);
  assert.equal(selected, undefined);
  checkpoint = null;
  await submit(root);
  assert.match(text(root), /differs from its Drive listing/);
  assert.equal(selected.id, snapshot.id);
  assert.equal(await exists(), false);
  data = backup.slice(0, -1);
  await submit(root);
  assert.equal(await exists(), false);
  data = backup;
  input.value = 'fictional wrong key';
  await submit(root);
  assert.equal(await exists(), false);
  input.value = pass;
  await submit(root);
  assert.equal(opened[1], null);
  assert.equal(writes, 0);
  opened[0].close();
  const reopened = await unlock(pass);
  assert.deepEqual(reopened.journal, journal);
  for (const [i, session] of reopened.journal.sessions.entries()) {
    assert.deepEqual(await session.photos.crown.blob.arrayBuffer(), await journal.sessions[i].photos.crown.blob.arrayBuffer());
  }
  reopened.close();
  await assert.rejects(restore(backup, pass), { code: 'EXISTS' });
  const retained = await unlock(pass);
  assert.deepEqual(retained.journal, journal);
  retained.close();
});

test('export review through real cloud upload keeps selection, receipts and confirmed links across a quota failure', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', {
    createElement: tag => new Element(tag),
    createTextNode: value => Object.assign(new Element('#text'), { textContent: value }),
  });
  mockGlobal(t, 'indexedDB', device());
  const journal = emptyJournal();
  const session = makeSession();
  const jpeg = bytes => ({ id: crypto.randomUUID(), blob: new Blob([bytes], { type: 'image/jpeg' }) });
  session.photos.front = jpeg('fictional front');
  session.photos.top = jpeg('unselected photo');
  journal.sessions.push(session);
  const lifetime = new AbortController();
  const server = mockDrive();
  const drive = {};
  let options, attempts = 0, owner = fictionalAccount();
  const vault = { journalId: 'fictional-journal', assertCurrent: server.verify, save: async () => {} };
  const store = writer(vault, journal, () => true);
  const sync = createJournalSync({ vault, store, drive, signal: lifetime.signal });
  t.after(() => lifetime.abort());
  const ctx = {
    signal: lifetime.signal, get: store.get, drive, sync, assertCurrent: server.verify,
    go(page, selection) { assert.equal(page, 'sync'); options = selection; },
  };
  const unmount = mountDrive(root, ctx, { client: 'fictional' });
  await activate(button(root, 'Choose photos for Google Drive'));
  unmount();
  assert.deepEqual(options.photoIds, Object.values(session.photos).map(photo => photo.id));
  const connect = (token, signal) => createCloud(token, signal, async (url, init) => {
    if (url.includes('/upload/') && ++attempts === 2) {
      return Response.json({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }, { status: 403 });
    }
    return server.request(url, init);
  });
  let close;
  async function reconnect() {
    close?.();
    await sync.connected(owner);
    close = mountSync(root, { ...ctx, options }, { client: 'fictional', connect, measure: async () => 512 });
    await t.waitFor(() => assert.ok(button(root, 'Refresh photo list') && !walk(root).some(node => node.inert)));
  }
  t.after(() => close?.());
  await reconnect();
  assert.match(text(root), /Journal sync/);
  assert.doesNotMatch(text(root), /Encrypted journal sync/, 'readable photos are not encrypted');
  assert.match(text(root), /Separate photo files in Google Drive/);
  assert.ok(button(root, 'Upload 3 photos'));
  const exclude = walk(root).filter(node => node.type === 'checkbox' && node.checked).at(-1);
  exclude.checked = false;
  exclude.onchange();
  await activate(button(root, 'Refresh photo list'));
  assert.equal(server.state.writes.length, 0);
  await activate(button(root, 'Upload 2 photos'));
  await t.waitFor(() => assert.ok(button(root, 'Upload 1 photo') && !walk(root).some(node => node.inert)));
  assert.match(text(root), /1 of 2 photos confirmed/);
  assert.match(text(root), /storage is full/);
  assert.equal(store.get().sessions[0].photos.crown.remote.preview, false);
  assert.equal(store.get().sessions[0].photos.front.remote, undefined);
  assert.equal(button(root, 'Keep a smaller version here'), undefined);
  await activate(button(root, 'Upload 1 photo'));
  await t.waitFor(() => assert.ok(!walk(root).some(node => node.inert)));
  assert.match(text(root), /Last export to fictional@example.invalid · 1 of 1 photos confirmed/);
  assert.match(text(root), /Photos · 2 saved here and in Drive/);
  assert.equal(button(root, 'Upload 0 photos').disabled, true);
  assert.equal(store.get().sessions[0].photos.front.remote.preview, false);
  assert.equal(store.get().sessions[0].photos.top.remote, undefined);
  const uploaded = server.state.writes.filter(item => item.bytes);
  assert.deepEqual(uploaded.map(item => item.bytes), ['fictional crown', 'fictional front']);
  assert.ok(uploaded.every(item => item.body.appProperties.edge === '512'));
  assert.equal(sync.read().enabled, false);
  await activate(button(root, 'Select all new'));
  await activate(button(root, 'Disconnect'));
  assert.doesNotMatch(text(root), /fictional@example.invalid|Last export/);
  owner = { ...fictionalAccount(), accountId: 'another-account', email: 'another@example.invalid' };
  await reconnect();
  assert.equal(button(root, 'Upload 0 photos').disabled, true);
  assert.doesNotMatch(text(root), /fictional@example.invalid|Last export/);
  await activate(button(root, 'Disconnect'));
  owner = fictionalAccount();
  await reconnect();
  assert.ok(button(root, 'Upload 1 photo'));
  assert.match(text(root), /Last export to fictional@example.invalid/);
  assert.equal(server.state.writes.filter(item => item.bytes).length, 2);
  // The synthetic folders lack owner IDs. Wait for the read-only verification
  // to finish before tearing down this account and its document.
  await t.waitFor(() => assert.match(text(root), /Could not verify the photo folder/));
});

test('a stale Get full photo button cannot turn a deleted preview into a fresh import', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const session = makeSession();
  const preview = session.photos.crown;
  preview.remote = { fileId: 'drive-file', sourceId: crypto.randomUUID(), preview: true, sha256: 'a'.repeat(64) };
  const row = {
    date: session.date, created: session.created, sessionId: session.id, viewId: 'crown',
    photoId: preview.remote.sourceId, fileId: preview.remote.fileId, sha256: preview.remote.sha256,
    edge: 2048, size: 25000,
  };
  const store = writer(null, { ...emptyJournal(), sessions: [session] }, () => true);
  let reads = 0;
  const cleanup = mountSync(root, {
    drive: { connection: fictionalAccount() }, get: store.get, update: store.update,
    signal: new AbortController().signal, async assertCurrent() {},
  }, {
    client: 'fictional', measure: async () => row.edge,
    connect: () => ({ list: async () => [row], download: async () => { reads++; return preview.blob; } }),
  });
  t.after(cleanup);
  await t.waitFor(() => assert.ok(button(root, 'Get full photo')));
  await store.update(next => { next.sessions = []; });
  await activate(button(root, 'Get full photo'));
  assert.match(text(root), /photo changed/);
  assert.equal(reads, 0);
  assert.deepEqual(store.get().sessions, []);
});

test('only an explicit file permission denial isolates a parent lookup to its own journal', async t => {
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const owner = fictionalAccount();
  const identity = await backupIdentity(initialBackup);
  const digest = await sha256(initialBackup);
  const healthy = {
    id: 'healthy', ownedByMe: true, shared: false, trashed: false, mimeType: 'application/octet-stream',
    size: String(initialBackup.size), sha256Checksum: digest, createdTime: '2026-10-11T09:00:00Z',
    appProperties: { 'hair-stills': 'journal-snapshot-v1', ...identity, digest },
  };
  const restricted = {
    ...healthy, id: 'restricted',
    appProperties: { ...healthy.appProperties, journalId: 'a'.repeat(32), parent1: 'denied-parent' },
  };
  for (const [status, reasons, globalError] of [
    [403, ['insufficientFilePermissions']],
    [403, ['appNotAuthorizedToFile']],
    [403, ['userRateLimitExceeded'], /request limit/],
    [403, ['insufficientFilePermissions', 'rateLimitExceeded'], /request limit/],
    [403, ['storageQuotaExceeded'], /storage is full/],
    [403, ['forbidden'], /denied access/],
    [403, [], /denied access/],
    [401, [], /expired/],
    [429, [], /request limit/],
    [503, [], /temporarily unavailable/],
  ]) {
    const { root } = rootAndHead();
    const requests = [], writes = [];
    let opened;
    const request = async (target, options) => {
      assert.equal(options.method ?? 'GET', 'GET');
      const url = new URL(target);
      const id = url.pathname.split('/').at(-1);
      requests.push(id);
      if (url.searchParams.has('q')) return Response.json({ files: [restricted, healthy] });
      if (id === 'denied-parent') return Response.json({
        error: { message: 'sensitive details', errors: reasons.map(reason => ({ reason })) },
      }, { status });
      assert.equal(id, healthy.id);
      return url.searchParams.has('alt') ? new Response(initialBackup) : Response.json(healthy);
    };
    const cleanup = mountGoogleStart(root, {
      client: 'fictional', signal: new AbortController().signal, authorize: async () => owner,
      connect: (token, signal) => createCloud(token, signal, request),
      restoreVault: async () => ({ ...identity, journal: emptyJournal() }),
      getCheckpoint: id => ({ read: async () => null, write: async (_, state) => writes.push([id, state.head]) }),
      onOpen: (_, account) => { opened = account; },
    });
    try {
      await activate(button(root, 'Choose Google account'));
      assert.deepEqual(requests, globalError ? ['files', 'files', 'denied-parent'] : ['files', 'files', 'denied-parent', 'files', 'files']);
      assert.doesNotMatch(text(root), /sensitive details/);
      assert.equal(button(root, 'Create and sync journal'), undefined);
      if (globalError) {
        assert.match(text(root), globalError);
        assert.equal(button(root, 'Restore and sync journal'), undefined);
        assert.equal(button(root, 'Recover a local copy'), undefined);
        assert.deepEqual(writes, []);
      } else {
        assert.ok(button(root, 'Recover a local copy'));
        assert.ok(button(root, 'Restore and sync journal'));
        assert.deepEqual(walk(root).filter(el => el.tagName === 'option').map(el => el.value), [healthy.id]);
        await submit(root);
        assert.equal(opened, owner);
        assert.deepEqual(writes, [[identity.journalId, healthy.id]]);
        assert.deepEqual(requests.slice(5), [healthy.id, healthy.id]);
      }
    } finally {
      cleanup();
    }
  }
});

test('Google restore discovers extended Drive histories and keeps the legacy writer off for the entire journal', async t => {
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const identity = await backupIdentity(initialBackup);
  const version = { ...identity, id: 'version', created: 1, parents: [] };
  const incremental = { ...version, objectVersion: 1 };
  const legacyHead = { ...version, id: 'legacy-head', parents: [incremental.id], created: 2 };
  const other = { ...version, journalId: 'b'.repeat(32), id: 'other' };
  for (const scenario of ['extended list', 'mixed discovery', 'fetched ancestor']) {
    const { root } = rootAndHead();
    let opened, selected, writes = 0;
    const head = scenario === 'extended list' ? incremental : legacyHead;
    const adapter = {
      ...createCloud('fictional', new AbortController().signal, async () => Response.json({ files: [] })),
      listJournals: async () => [incremental],
      journalFile: async id => id === incremental.id ? incremental : null,
      downloadJournal: async item => { selected = item; return initialBackup; },
    };
    if (scenario !== 'extended list') {
      adapter.discoverJournals = async () => ({
        files: scenario === 'mixed discovery' ? [other, incremental, legacyHead] : [other, legacyHead],
        incomplete: new Set(),
      });
    }
    const cleanup = mountGoogleStart(root, {
      client: 'fictional', signal: new AbortController().signal, authorize: async () => fictionalAccount(),
      connect: () => adapter, restoreVault: async () => ({ ...identity, journal: emptyJournal() }),
      getCheckpoint: () => ({ read: async () => null, write: async () => { writes++; } }),
      onOpen: (...args) => { opened = args; },
    });
    try {
      await activate(button(root, 'Choose Google account'));
      assert.equal(button(root, 'Create and sync journal'), undefined);
      assert.deepEqual(walk(root).filter(el => el.tagName === 'option').map(el => el.value),
        scenario === 'extended list' ? [] : [other.id]);
      await activate(button(root, 'Recover a local copy'));
      assert.deepEqual(walk(root).filter(el => el.tagName === 'option').map(el => el.value), [head.id]);
      assert.ok(button(root, 'Verify and save locally'));
      await submit(root);
      assert.equal(selected.id, head.id);
      assert.equal(opened[1], null);
      assert.equal(writes, 0);
    } finally {
      cleanup();
    }
  }
});

test('pause takes effect before a pending photo list returns',async t=>{
  const { root }=rootAndHead()
  mockGlobal(t,'document',{createElement:tag=>new Element(tag)})
  const wait=Promise.withResolvers()
  let enabled=true,listing=false
  const sync={
    read:()=>({enabled,result:{kind:'waiting'},statusText:'Pending'}),
    configure:async choice=>{enabled=choice},
    subscribe(listener){listener();return ()=>{}},
  }
  const journal=emptyJournal()
  const cleanup=mountSync(root,{
    drive:{connection:fictionalAccount()},signal:new AbortController().signal,get:()=>journal,sync,async assertCurrent(){},
  },{client:'fictional',connect:()=>({list:()=>{listing=true;return wait.promise}})})
  t.after(cleanup)
  await t.waitFor(()=>assert.ok(listing))
  await activate(button(root,'Pause journal sync'))
  assert.equal(enabled,false)
  assert.match(text(root),/sync paused/)
  wait.resolve([])
})

test('a Google return never triggers a second sign-in and an explicit switch clears the password', async t => {
  const { root } = rootAndHead();
  mockGlobal(t, 'document', { createElement: tag => new Element(tag) });
  const account = fictionalAccount();
  let requests = 0;
  const cleanup = mountGoogleStart(root, {
    signal: new AbortController().signal, client: 'fictional', autoStart: true,
    returned: account,
    async authorize() { requests++; },
    connect: () => ({ listJournals: async () => [] }),
    onBack() {},
  });
  t.after(cleanup);
  await new Promise(setImmediate);
  assert.ok(button(root, 'Create and sync journal'));
  assert.equal(requests, 0);
  const password = walk(root).find(node => node.type === 'password');
  password.value = 'fixture example';
  await activate(button(root, 'Change Google account'));
  await new Promise(setImmediate);
  assert.equal(password.value, '');
  assert.equal(requests, 1);
  assert.doesNotMatch(text(root), /could not open/i);
});

test('an independent local recovery downloads the chosen Drive snapshot without linking or replacing the account journal', async t => {
  mockGlobal(t,'document',{createElement:tag=>new Element(tag)})
  const {root}=rootAndHead()
  const identity=await backupIdentity(initialBackup)
  const file={...identity,id:'saved',parents:[],created:1}
  let opened,downloads=0
  const clean=mountGoogleStart(root,{
    client:'fixture',signal:new AbortController().signal,copyOnly:true,returned:fictionalAccount(),autoStart:true,
    connect:()=>({listJournals:async()=>[file],downloadJournal:async row=>{
      assert.equal(row.id,file.id)
      downloads++
      return initialBackup
    }}),
    restoreVault:async blob=>{assert.equal(blob,initialBackup);return identity},
    getCheckpoint:()=>({read:async()=>null}),
    onOpen:(...args)=>{opened=args},
  })
  t.after(clean)
  await t.waitFor(()=>assert.ok(button(root,'Verify and save locally')))
  assert.equal(button(root,'Create and sync journal'),undefined)
  assert.equal(button(root,'Restore and sync journal'),undefined)
  assert.equal(downloads,0)
  await submit(root)
  assert.equal(downloads,1)
  assert.deepEqual(opened,[identity,null])
})

test('Drive picker authenticates the chosen saved journal without resetting its sync checkpoint',async t=>{
  const {root}=rootAndHead()
  mockGlobal(t,'document',{createElement:tag=>new Element(tag)})
  const account=fictionalAccount()
  const first={...await backupIdentity(initialBackup),id:'first',parents:[],created:1}
  const second={...first,id:'second',parents:['first'],created:2}
  const vault={journal:emptyJournal()}
  let opened
  const clean=mountGoogleStart(root,{
    client:'fixture',signal:new AbortController().signal,returned:account,autoStart:true,browseOnly:true,
    connect:()=>({listJournals:async()=>[first,second],downloadJournal:async()=>initialBackup}),
    async selectJournal(active,file,blob,password){
      assert.equal(active,account)
      assert.equal(file,second)
      assert.equal(blob,initialBackup)
      assert.equal(password,'fictional drive')
      return vault
    },
    restoreVault:()=>assert.fail(),getCheckpoint:()=>assert.fail(),
    onOpen:(...args)=>{opened=args},
  })
  t.after(clean)
  await t.waitFor(()=>assert.ok(button(root,'Open Drive journal')))
  assert.equal(button(root,'Start a separate journal'),undefined)
  walk(root).find(n=>n.type==='password').value='fictional drive'
  await submit(root)
  assert.deepEqual(opened,[vault,account])
})

test('Drive sync requires a destination choice and rechecks the listing before enabling separate sync',async t=>{
  const {root}=rootAndHead()
  mockGlobal(t,'document',{createElement:tag=>new Element(tag)})
  const connection=fictionalAccount()
  const first={...await backupIdentity(initialBackup),id:'first',parents:[],created:1}
  const files=[first]
  let enabled=false
  const sync={
    read:()=>({enabled,result:{kind:'off'},statusText:''}),
    subscribe(fn){fn();return ()=>{}},
    async configure(value){enabled=value},
  }
  const controller=new AbortController()
  const clean=mountSync(root,{
    drive:{connection},signal:controller.signal,sync,async assertCurrent(){},
    get:()=>emptyJournal(),vault:{journalId:'other'},openMerged:()=>assert.fail(),
  },{client:'fictional',connect:()=>({list:async()=>[],listJournals:async()=>files})})
  t.after(()=>{controller.abort();clean()})
  await t.waitFor(()=>assert.ok(button(root,'Merge with Drive journal')))
  assert.equal(button(root,'Turn on journal sync'),undefined)
  await activate(button(root,'Merge with Drive journal'))
  assert.ok(button(root,'Preview merge'))
  await activate(button(root,'Cancel'))
  await t.waitFor(()=>assert.ok(button(root,'Keep separate')))
  const turnOn=async()=>{
    await activate(button(root,'Keep separate'))
    const box=walk(root).find(n=>n.type==='checkbox'&&visible(n))
    box.checked=true
    box.onchange()
    await activate(button(root,'Turn on journal sync'))
  }
  files.push({...first,id:'second',parents:['first'],created:2})
  await turnOn()
  assert.equal(enabled,false)
  await t.waitFor(()=>assert.ok(button(root,'Keep separate')))
  await turnOn()
  assert.equal(enabled,true)
})

test('one incomplete or competing journal cannot hide a healthy merge destination',async()=>{
  const {mergeCandidates}=await import('../src/drive-merge.mjs')
  const file={id:'head',journalId:'healthy',parents:[],created:1}
  const files=[file,{...file,id:'a',journalId:'broken',parents:['missing']},
    {...file,id:'b',journalId:'fork'},{...file,id:'c',journalId:'fork'}]
  const api={discoverJournals:async()=>({files,incomplete:new Set(['damaged'])}),
    journalFile:async()=>{throw Object.assign(Error(),{status:403,filePermission:true})}}
  assert.deepEqual(await mergeCandidates(api,'source'),{choices:[file],unavailable:3})
  api.journalFile=async()=>{throw Object.assign(Error(),{status:403})}
  await assert.rejects(mergeCandidates(api,'source'),{status:403})
})

test('a late 401 from a JPEG listing cannot drop the renewed Google connection',async t=>{
  mockGlobal(t,'document',{createElement:tag=>new Element(tag)})
  const {root}=rootAndHead()
  const drive={connection:fictionalAccount()}
  const stale=Promise.withResolvers()
  const calls=[]
  let update,disconnects=0
  const sync={
    disconnect(){disconnects++;drive.connection=null},
    read:()=>({result:{kind:'off'}}),
    subscribe(fn){update??=fn;fn();return ()=>{}},
  }
  const signal=new AbortController().signal
  t.after(mountSync(root,{drive,sync,signal,get:emptyJournal,assertCurrent:async()=>{}},{
    client:'fixture',connect:token=>({list:async()=>{
      calls.push(token)
      return calls.length===1?stale.promise:[]
    }}),
  }))
  await t.waitFor(()=>assert.equal(calls.length,1))
  const next=drive.connection={...fictionalAccount(),token:'renewed'}
  update()
  stale.reject(Object.assign(Error(),{reconnect:true}))
  await t.waitFor(()=>assert.equal(calls.length,2))
  assert.equal(calls[1],next.token)
  assert.equal(drive.connection,next)
  assert.equal(disconnects,0)
})
