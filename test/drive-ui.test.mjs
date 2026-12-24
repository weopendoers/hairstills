import assert from 'node:assert/strict';
import test from 'node:test';
import { mountDrive } from '../src/drive.mjs';
import { emptyJournal } from '../src/shared.mjs';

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

  replaceChildren() { this.children = []; }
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
  await element.events.get('click')();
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
  assert.equal(archive.download, 'Hairmoir-photos.zip');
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
      return Response.json({ user: { emailAddress: 'fictional@example.invalid' } });
    }
    return new Response('', { status: 403 });
  });
  fictionalPage(t, false, page);
  assert.equal(head.children.length, 0);
  assert.equal(requests.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(button(root, 'Upload 1 photo'), undefined);

  const client = walk(root).find(element => element.type === 'text');
  if (client) {
    client.value = 'fictional.apps.googleusercontent.com';
    client.events.get('input')();
  }
  await activate(button(root, 'Enable Google sign-in'));
  assert.deepEqual(scripts, ['https://accounts.google.com/gsi/client']);
  assert.equal(calls.length, 0);
  assert.equal(requests.length, 0);

  await activate(button(root, 'Choose Google account'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].scope, 'https://www.googleapis.com/auth/drive.file');
  assert.equal(calls[0].include_granted_scopes, false);
  assert.equal(requests.length, 1);
  assert.match(text(root), /fictional@example\.invalid/);

  await activate(button(root, 'Upload 1 photo'));
  assert.equal(requests.length, 2);
  assert.match(requests[1], /\/files\?/);
  await activate(button(root, 'Disconnect'));
  assert.doesNotMatch(text(root), /fictional@example\.invalid/);
  assert.equal(button(root, 'Upload 1 photo'), undefined);
});
