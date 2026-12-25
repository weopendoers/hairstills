import assert from 'node:assert/strict';
import { existsSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { senders, signals } from '../scripts/data-flows.mjs';
import { record, repository } from './release-checks-fixture.mjs';

test('passes unchanged code, documentation-only changes and a complete release', t => {
  const repo = repository(t);
  repo.passes(repo.base);
  repo.write('docs/note.md', 'Internal note.\n');
  repo.commit();
  repo.passes(repo.base);
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.release();
  repo.commit();
  repo.passes(repo.base);
});

// Each case is otherwise a complete release, so only the data-flow check can stop it.
const old = 'Photos you select go to Photos Example for analysis.';
for (const [name, change, signal] of [
  ['a new destination', repo => repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n"), 'host collect.example'],
  ['a new connect-src host', repo => repo.replace('build.mjs', "'self' https", "'self' https://collect.example https"), 'connect-src https://collect.example'],
  ['a wildcard connect-src', repo => repo.replace('build.mjs', "connect-src 'self'", "connect-src 'self' *"), 'connect-src *'],
  ['a missing form-action', repo => repo.replace('build.mjs', `, "form-action 'self'"`, ''), 'form-action (missing)'],
  ['a new OAuth scope', repo => repo.write('functions/session.js', "const scope = 'https://www.googleapis.com/auth/gmail.send'\n"), 'scope gmail.send'],
  ['a new kind of storage', repo => repo.write('src/page.mjs', 'localStorage.name = name\n'), 'feature localStorage'],
  ['a new stored name', repo => repo.write('src/page.mjs', "const key = 'visit-count'\nstorage.setItem(key, 1)\n"), 'browser key visit-count'],
]) {
  test(`fails on ${name} until the policy has a new sentence for it`, t => {
    const repo = repository(t);
    change(repo);
    repo.release();
    const named = new RegExp(signal.replace(/[*()]/g, '\\$&'));
    repo.fails(repo.base, named);
    const added = 'This version also shares something new.';
    const disclose = sentence => repo.edit(flows => {
      for (const missing of ['host collect.example', 'host www.googleapis.com', signal]) {
        if (signals(new Map(['src/page.mjs', 'build.mjs', 'functions/session.js'].map(path => [path, { text: repo.read(path) }]))).has(missing)) {
          flows.signals[missing] = sentence;
        }
      }
    });
    disclose(old);
    repo.fails(repo.base, new RegExp(named.source + '.*already said that'));
    disclose(added);
    repo.fails(repo.base, new RegExp(named.source + '.*not in src/privacy\\.html'));
    repo.replace('src/privacy.html', '</body>', `<p>${added}</p></body>`);
    repo.commit();
    repo.passes(repo.base, named);
  });
}

test('accepts a plain link with a reason and reports records without a match', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "export const guide = 'https://guide.example/start'\n");
  repo.release();
  repo.edit(flows => { flows.signals['host guide.example'] = { link: 'Opens the guide when tapped.' }; });
  repo.passes(repo.base, /host guide\.example/);
  repo.write('src/help.html', '<!doctype html><p>Help</p>\n');
  repo.fails(repo.base, /host help\.example is no longer/);
  repo.edit(flows => {
    delete flows.signals['host help.example'];
    flows.signals['feature fetch'] = { link: 'This is not a link at all.' };
  });
  repo.fails(repo.base, /feature fetch.*not a link/);
  rmSync(join(repo.root, record));
  repo.fails(repo.base, /Missing or invalid/);
});

test('needs one note per release when a sending module changes and the policy does not', t => {
  const repo = repository(t);
  repo.replace('src/ai-provider.mjs', 'body })', 'body: { body, email } })');
  repo.write('functions/session.js', '// Rewritten\n');
  repo.release();
  repo.fails(repo.base, /functions\/session\.js, src\/ai-provider\.mjs\. Update src\/privacy\.html, or set "review"/);
  const review = (version, note = 'The same photos go to the same service.') => repo.edit(flows => { flows.review = { version, note }; });
  for (const [version, note] of [['0.1.0'], ['0.3.0'], [undefined], ['0.2.0', '']]) {
    review(version, note);
    repo.fails(repo.base, /"review"/);
  }
  review('0.2.0');
  const first = repo.commit();
  repo.passes(repo.base, /changed and the policy did not: The same photos/);
  // A later release needs its own note, but the wording can repeat.
  repo.write('functions/session.js', '// Rewritten again\n');
  repo.release('Find older photos from the calendar.', '0.3.0');
  repo.fails(first, /"review"/);
  review('0.3.0');
  repo.commit();
  repo.passes(first);
  // An older live version is covered by a note made since then, even after more releases.
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.release('Read clearer titles on small screens.', '0.4.0');
  repo.passes(repo.base);
});

test('accepts a policy change instead of the note, but not a new version number', t => {
  const repo = repository(t);
  repo.replace('src/ai-provider.mjs', 'body })', 'body: { body, email } })');
  repo.release();
  repo.fails(repo.base, /"review"/);
  repo.replace('src/privacy.html', '</body>', '<p>Your email goes with them.</p></body>');
  repo.passes(repo.base, /src\/ai-provider\.mjs changed and so did the policy/);
});

test('covers a sending module that is renamed or deleted, and refuses links', t => {
  const repo = repository(t);
  renameSync(join(repo.root, 'src/ai-provider.mjs'), join(repo.root, 'src/sender.mjs'));
  repo.release();
  repo.fails(repo.base, /src\/ai-provider\.mjs\. Update/);
  symlinkSync('page.mjs', join(repo.root, 'src/link.mjs'));
  repo.fails(repo.base, /src\/link\.mjs/);
});

test('ordinary edits outside the sending modules need no record change', t => {
  for (const change of [
    repo => repo.replace('src/page.mjs', 'title', 'heading'),
    repo => repo.write('src/page.mjs', '// Explained.\nexport const title = "Journal"\n'),
    repo => repo.write('src/page.mjs', "import { send } from './ai-provider.mjs'\nexport const use = () => send(note)\n"),
    repo => renameSync(join(repo.root, 'src/page.mjs'), join(repo.root, 'src/journal.mjs')),
    repo => repo.write('src/style.css', 'p { color: green }\n'),
    repo => repo.replace('src/help.html', 'Help', 'Read the guide'),
    repo => repo.write('test/page.test.mjs', "fetch('https://fictional.example')\n"),
  ]) {
    const repo = repository(t);
    change(repo);
    repo.release();
    repo.passes(repo.base);
  }
});

test('reads features and stored names only where the code states them', () => {
  const names = text => [...signals(new Map([['src/page.mjs', { text }]])).keys()];
  for (const [feature, code] of [
    ['fetch', 'fetch(url)'], ['fetch', '(send = fetch) => send(url)'], ['XMLHttpRequest', 'new XMLHttpRequest()'],
    ['sendBeacon', 'navigator.sendBeacon(url)'], ['WebSocket', 'new WebSocket(url)'], ['EventSource', 'new EventSource(url)'],
    ['WebRTC', 'new RTCPeerConnection()'], ['localStorage', 'win.localStorage.x = 1'], ['sessionStorage', 'sessionStorage.x = 1'],
    ['indexedDB', 'indexedDB.deleteDatabase(name)'], ['caches', 'caches.open(name)'], ['cookies', 'document.cookie = value'],
    ['cookies', "headers.set('Set-Cookie', value)"], ['file picker', 'showSaveFilePicker()'], ['camera', 'media.getUserMedia({ audio: false })'],
    ['microphone', '({ audio: true })'], ['microphone', "'microphone=(self)'"], ['motion sensors', "on('deviceorientation', use)"],
    ['notifications', 'Notification.requestPermission()'], ['notifications', 'registration.showNotification(title)'],
    ['media recording', 'new MediaRecorder(stream)'], ['geolocation', 'navigator.geolocation.watchPosition(use)'],
    ['clipboard', 'navigator.clipboard.readText()'], ['clipboard', 'event.clipboardData'], ['share', 'navigator.share(data)'],
    ['notifications', 'new Notification(text)'], ['notifications', 'worker.pushManager.subscribe()'], ['passkeys', 'navigator.credentials.get({})'],
  ]) assert.deepEqual(names(code), ['feature ' + feature], code);
  assert.deepEqual(names("store.setItem('theme', x); const key = id => 'zoom-' + id\nstore.setItem(key(1), x)"),
    ['browser key theme', 'browser key zoom-']);
  assert.deepEqual(names("const NAME = 'photos'\nrequest.result.createObjectStore(NAME); vault.sealPrivate(`notes/${id}`, x)"),
    ['database photos', 'private data notes/']);
  assert.deepEqual(names("const key =\n  'Zoom'\nstore.setItem(key, x)\nfunction other() { const key = 'escape' }"), ['browser key Zoom']);
  assert.deepEqual(names("'camera=(self), microphone=(), geolocation=()'"), []);
  assert.deepEqual(names("store.setItem(slot, x); const text = 'The clipboard is empty.'; const slot = base + ':' + id"), []);
  assert.deepEqual(names("scope: 'openid email'"), ['scope openid']);
});

test('keeps the entry of a stored name whose constant moves to another file', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "const key = 'visit-count'\nstorage.setItem(key, 1)\n");
  repo.edit(flows => { flows.signals['browser key visit-count'] = old; });
  const base = repo.commit();
  repo.write('src/page.mjs', "import { key } from './names.mjs'\nstorage.setItem(key, 1)\n");
  repo.write('src/names.mjs', "export const key = 'visit-count'\n");
  repo.release();
  repo.passes(base);
  rmSync(join(repo.root, 'src/names.mjs'));
  repo.fails(base, /browser key visit-count is no longer/);
});

test('every listed sending module exists', () => {
  assert.ok(senders.length > 10);
  for (const path of senders) assert.ok(existsSync(new URL('../' + path, import.meta.url)), path);
});
