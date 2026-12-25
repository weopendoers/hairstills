import assert from 'node:assert/strict';
import test from 'node:test';
import { mountGoogleStart, mountSync } from '../src/sync.mjs';
import { connectWindow, loadGoogle, signIn } from '../src/google.mjs';
import { mountDrive } from '../src/drive.mjs';
import { emptyJournal } from '../src/shared.mjs';

test('sign-in opens without an opener and abort closes its one-time channel', async () => {
  let channel, opened;
  const sent = [];
  const host = {
    BroadcastChannel: class {
      constructor(name) { channel = this; this.name = name; }
      postMessage(msg) { sent.push(msg.type); }
      close() { this.closed = true; }
    },
    open(...args) { opened = args; },
  };
  const controller = new AbortController();
  const pending = connectWindow('fake', controller.signal, host);
  assert.match(opened[2], /noopener/);
  assert.match(opened[0], /^\.\/signin\.html#[a-f0-9-]{36}$/);
  assert.equal(channel.name, 'hair-stills-login-' + opened[0].split('#')[1]);
  channel.onmessage({data:{type:'ready'}});
  controller.abort();
  await assert.rejects(pending, /canceled/);
  assert.deepEqual(sent, ['start','close']);
  assert.equal(channel.closed, true);
  assert.equal(channel.onmessage, null);
});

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

test('enabling sign-in loads GIS, signing in checks the account, and only a separate click starts upload', async t => {
  const page = rootAndHead();
  const { root, head } = page;
  const requests = [];
  const calls = [];
  const scripts = [];
  const fakeGoogle = {
    accounts: { oauth2: {
      initTokenClient(options) {
        calls.push(options);
        return { requestAccessToken() {
          options.callback({ access_token: 'fictional-token', expires_in: 3600 });
        } };
      },
      hasGrantedAllScopes: (_response, scope) => scope === 'https://www.googleapis.com/auth/drive.file',
    } },
  };
  mockGlobal(t, 'google', undefined);
  head.append = script => {
    Element.prototype.append.call(head, script);
    scripts.push(script.src);
    queueMicrotask(() => {
      globalThis.google = fakeGoogle;
      script.onload();
    });
  };
  mockGlobal(t, 'fetch', async url => {
    requests.push(String(url));
    if (String(url).includes('/about?')) {
      return Response.json({ user: { emailAddress: 'fictional@example.invalid', permissionId: 'fictional-account' } });
    }
    return Response.json({files:[]});
  });
  const controller = new AbortController();
  const signal = controller.signal;
  const journal = emptyJournal();
  const drive = {};
  mockGlobal(t, 'document', {head, createElement: tag => new Element(tag)});
  const cleanup = mountSync(root, {
    get: () => journal, options: {}, drive, signal, demo: false, async assertCurrent() {},
  }, {
    client: '123-test.apps.googleusercontent.com',
    authorize: async (id, pending) => {
      await loadGoogle(pending, globalThis);
      return signIn(id, pending, globalThis);
    },
  });
  t.after(cleanup);
  assert.equal(head.children.length, 0);
  assert.equal(requests.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(button(root, 'Upload 1 photo'), undefined);

  assert.equal(walk(root).some(el=>el.type==='text'),false);
  await activate(button(root, 'Connect Google Drive'));
  assert.deepEqual(scripts, ['https://accounts.google.com/gsi/client']);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].scope, 'https://www.googleapis.com/auth/drive.file');
  assert.equal(calls[0].include_granted_scopes, false);
  assert.equal(calls[0].client_id, '123-test.apps.googleusercontent.com');
  assert.equal(requests.length, 2);
  assert.match(requests[1], /files[?]/);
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
  const vault = { journal: emptyJournal(), journalId: 'a'.repeat(32), revision: 'fictional-revision', close() {} };
  const version = { id: 'fixture-version', journalId: vault.journalId, revision: vault.revision, parents: [],
    created: Date.UTC(2026, 11, 2) };
  for (const fresh of [true, false]) {
    const pending = new AbortController();
    let opened, optIn, providerCalls = 0;
    const done = new Promise(resolve => { opened = resolve; });
    const api = {
      async listJournals() { return fresh ? [] : [version]; },
      async downloadJournal(row) {
        assert.equal(row.id, version.id);
        return new Blob(['fictional encrypted journal'], { type: 'application/octet-stream' });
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
      async createVault(password) {
        assert.ok(fresh);
        assert.equal(password, 'fictional password');
        return vault;
      },
      async restoreVault(blob, password) {
        assert.ok(!fresh);
        assert.equal(password, 'fictional password');
        assert.equal(await blob.text(), 'fictional encrypted journal');
        return vault;
      },
      onOpen: (...args) => opened(args),
    });
    assert.equal(providerCalls, 0);
    await activate(button(root, 'Choose Google account'));
    await new Promise(setImmediate);
    assert.match(text(root), /fictional@example\.invalid/);
    assert.match(text(root), /turns on encrypted sync/);
    assert.ok(button(root, fresh ? 'Create and sync journal' : 'Restore and sync journal'));
    for (const input of walk(root).filter(element => element.type === 'password')) input.value = 'fictional password';
    walk(root).find(element => element.tagName === 'form').onsubmit({ preventDefault() {} });
    assert.deepEqual(await done, [vault, account]);
    assert.equal(optIn.enabled, true);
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
    viewId: 'front', size: photo.blob.size, edge: 2000, fileId: 'fictional-file' };
  const controller = new AbortController();
  const drive = { connection: { token: 'fictional-token', expires: Date.now() + 60_000, email: 'fictional@example.invalid' } };
  const cleanup = mountSync(root, {
    drive, get: () => journal, options: {}, signal: controller.signal, async assertCurrent() {},
  }, { client: 'fictional-client', connect: () => ({ list: async () => [row] }) });
  t.after(cleanup);
  await new Promise(setImmediate);
  const action = button(root, 'Replace full photo with preview');
  assert.ok(action);
  assert.equal(action.parent.tagName, 'details');
  assert.match(text(action.parent), /linked devices when they sync, including if you enable sync later/);
  assert.match(text(action.parent), /New backups there will contain the preview/);
  assert.ok(walk(root).some(element => element.tagName === 'summary' &&
    element.textContent === 'Replace full photos with previews'));
});
