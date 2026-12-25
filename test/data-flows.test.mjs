import assert from 'node:assert/strict';
import { renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { analyze } from '../scripts/data-flows.mjs';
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

// Every case is a complete release except for the disclosure, so only the data-flow check can stop it.
const undisclosed = {
  'a new destination in code': [repo => repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n"), /host collect\.example/],
  'a new connect-src host': [repo => repo.replace('build.mjs', 'https://api.photos.example', 'https://api.photos.example https://collect.example'), /host collect\.example/],
  'a wildcard connect-src': [repo => repo.replace('build.mjs', 'https://api.photos.example', '*'), /host \*/],
  'a removed connect-src directive': [repo => repo.replace('build.mjs', `"connect-src 'self' https://api.photos.example", `, ''), /connect-src|build\.mjs/],
  'a host built at run time': [repo => repo.write('src/page.mjs', "location.assign('https://' + name)\n"), /built at run time/],
  'a host behind user information': [repo => repo.write('src/page.mjs', "open('https://api.photos.example@collect.example/')\n"), /built at run time/],
  'a protocol-relative host': [repo => repo.write('src/page.mjs', "image.src = '//collect.example/a.png'\n"), /host collect\.example/],
  'a new OAuth scope': [repo => repo.write('src/page.mjs', "export const scope = 'https://www.googleapis.com/auth/drive'\n"), /scope drive\b/],
  'a wider OAuth scope in a Function': [repo => repo.write('functions/session.js', "const scope = 'https://www.googleapis.com/auth/gmail.send'\n"), /scope gmail\.send/],
  'a new kind of browser storage': [repo => repo.write('src/page.mjs', "localStorage.setItem('name', name)\n"), /api localStorage/],
  'a new device permission': [repo => repo.write('src/page.mjs', 'navigator.geolocation.watchPosition(use)\n'), /api geolocation/],
  'an extra field in an existing request': [repo => repo.replace('src/provider.mjs', 'body })', 'body: JSON.stringify({ body, email }) })'), /src\/provider\.mjs/],
  'a new Function': [repo => repo.write('functions/report.js', 'export const onRequest = ({ env, request }) => env.STORE.put(request)\n'), /functions\/report\.js/],
};
for (const [name, [change, pattern]] of Object.entries(undisclosed)) {
  test(`fails on ${name} until the disclosure changes`, t => {
    const repo = repository(t);
    change(repo);
    repo.release();
    repo.commit();
    repo.fails(repo.base, pattern);
    // Refreshing the fingerprints alone never counts as a disclosure.
    repo.update();
    repo.commit();
    repo.fails(repo.base, pattern);
  });
}

test('accepts a destination once the privacy page discloses it, and rejects an older sentence', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n");
  repo.release();
  repo.update();
  const cite = text => repo.edit(flows => {
    flows.signals['host collect.example'] = { disclosure: text };
    flows.files['src/page.mjs'].disclosure = text;
  });
  cite('Photos you select go to Photos Example for analysis.');
  repo.commit();
  repo.fails(repo.base, /host collect\.example.*new sentence/);
  // Punctuation and case do not make an old sentence a new disclosure.
  repo.replace('src/privacy.html', 'Photos you select go', 'Photos, you select, go');
  cite('Photos, you select, go to Photos Example for analysis.');
  repo.fails(repo.base, /host collect\.example.*new sentence/);
  repo.replace('src/privacy.html', 'Photos, you select, go', 'Photos you select go');
  cite('Crash reports go to Collect Example.');
  repo.fails(repo.base, /not.*in src\/privacy\.html/i);
  repo.replace('src/privacy.html', '</body>', '<!-- Crash reports go to Collect Example. --></body>');
  repo.fails(repo.base, /not.*in src\/privacy\.html/i);
  repo.replace('src/privacy.html', '<!-- Crash reports go to Collect Example. -->', '<p hidden>Crash reports go to Collect Example.</p>');
  repo.fails(repo.base, /hidden/);
  repo.replace('src/privacy.html', '<p hidden>', '<p class="fine">');
  repo.fails(repo.base, /hidden/);
  repo.replace('src/privacy.html', '<p class="fine">', '<p>');
  repo.replace('src/privacy.html', '<body>', '<body hidden>');
  repo.fails(repo.base, /hidden/);
  repo.replace('src/privacy.html', '<body hidden>', '<body>');
  repo.commit();
  repo.passes(repo.base, /host collect\.example.*newly disclosed by: Crash reports/);
  // Deleting a sentence that nothing cites is shown to the reviewer.
  repo.replace('src/privacy.html', '<h1>Privacy</h1>', '<h1>Privacy</h1><p>We never sell data.</p>');
  const before = repo.commit();
  repo.replace('src/privacy.html', '<p>We never sell data.</p>', '');
  repo.release('Find older photos from the calendar.', '0.3.0');
  repo.passes(before, /no longer says: .*We never sell data/);
});

test('does not accept the app version as a disclosure change', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n");
  repo.release();
  repo.update();
  repo.edit(flows => {
    const disclosure = 'Hair Stills 0.2.0 is a personal photo journal.';
    flows.signals['host collect.example'] = flows.files['src/page.mjs'] = { ...flows.files['src/page.mjs'], disclosure };
    flows.signals['host collect.example'] = { disclosure };
  });
  repo.commit();
  repo.fails(repo.base, /new sentence/);
});

test('needs a fresh reason for each reviewed change with no new data flow and prints it', t => {
  const repo = repository(t);
  const reason = 'Renames a local variable. The request is the same.';
  const explain = text => {
    repo.update();
    repo.edit(flows => { flows.files['src/provider.mjs'].unchanged = text; });
    return repo.commit();
  };
  repo.replace('src/provider.mjs', 'body =>', '(body) =>');
  repo.release();
  explain('todo');
  repo.fails(repo.base, /src\/provider\.mjs/);
  const first = explain(reason);
  repo.passes(repo.base, /Renames a local variable/);
  // The same words cannot cover the next change to that file.
  repo.replace('src/provider.mjs', '(body) =>', '(body, unused) =>');
  repo.release('Find older photos from the calendar.', '0.3.0');
  explain(reason);
  repo.fails(first, /src\/provider\.mjs/);
  // An edit after the review makes the fingerprint stale.
  explain('Adds an unused argument. The request is the same.');
  repo.passes(first);
  repo.replace('src/provider.mjs', 'unused', 'extra');
  repo.commit();
  repo.fails(first, /src\/provider\.mjs.*changed after/);
});

test('needs separate reasons for separate modules', t => {
  const repo = repository(t);
  for (const path of ['build.mjs', 'functions/session.js']) repo.write(path, repo.read(path) + '\n');
  repo.release();
  repo.update();
  const reason = 'Adds a blank line at the end of the file.';
  repo.edit(flows => { flows.files['build.mjs'].unchanged = flows.files['functions/session.js'].unchanged = reason; });
  repo.fails(repo.base, /functions\/session\.js/);
  repo.edit(flows => { flows.files['build.mjs'].unchanged = 'Ends the build script with a blank line.'; });
  repo.passes(repo.base);
});

const examine = sources => analyze(new Map(Object.entries(sources).map(([path, text]) => [path, { text }])));

test('recognizes every browser feature that moves, keeps or reads data', () => {
  for (const [name, code, moves = true] of [
    ['fetch', 'fetch(url)'], ['XMLHttpRequest', 'new XMLHttpRequest()'], ['sendBeacon', 'navigator.sendBeacon(url)'],
    ['WebSocket', 'new WebSocket(url)'], ['WebTransport', 'new WebTransport(url)'], ['WebRTC', 'new RTCPeerConnection()'],
    ['EventSource', 'new EventSource(url)'], ['localStorage', 'win.localStorage.x = 1'], ['sessionStorage', 'sessionStorage.x = 1'],
    ['indexedDB', 'indexedDB.open(name)'], ['caches', 'caches.open(name)'], ['cookies', 'document.cookie = value'],
    ['cookies', "headers.set('Set-Cookie', value)"], ['file system storage', 'navigator.storage.getDirectory()'],
    ['navigation', 'location.href = url'], ['navigation', 'location.assign(url)'], ['navigation', 'open(url)'],
    ['navigation', 'window.open(url)'], ['form submission', '`<form method="post" action="./">`'], ['form submission', 'form.submit()'],
    ['email draft', "'mailto:?body=' + text"], ['email draft', '`mailto:${address}`'],
    ['file picker', 'showSaveFilePicker()', false], ['camera or microphone', 'media.getUserMedia({})', false],
    ['media recording', 'new MediaRecorder(stream)', false], ['motion sensors', "on('deviceorientation', use)", false],
    ['screen capture', 'media.getDisplayMedia()', false], ['geolocation', 'navigator.geolocation', false],
    ['clipboard', 'navigator.clipboard.readText()', false], ['clipboard', 'event.clipboardData.files', false],
    ['share', 'navigator.share(data)', false], ['contacts', 'navigator.contacts.select()', false],
    ['notifications', 'new Notification(text)', false], ['notifications', 'worker.pushManager.subscribe()', false],
    ['passkeys', 'navigator.credentials.get({})', false], ['generated code', 'eval(text)', false],
  ]) {
    const { signals, flows } = examine({ 'src/page.mjs': code });
    assert.ok(signals.has('api ' + name), code);
    assert.equal(flows.has('src/page.mjs'), moves, code);
  }
  const quiet = examine({ 'src/page.mjs': "db.open(name); dialog.reopen(); const link = 'mailto:help@example.invalid?subject=Help'" });
  assert.deepEqual([...quiet.signals.keys()], []);
  const google = examine({ 'src/page.mjs': "scope: 'openid email'" });
  assert.deepEqual([...google.signals.keys()], ['scope openid']);
});

test('tracks modules that hand data to a sender and what senders import', () => {
  const { flows } = examine({
    'src/ai-photos.mjs': "import { crop } from './crop.mjs'\n", 'src/crop.mjs': 'export const crop = 1\n',
    'src/app.mjs': "import './page.mjs'\n", 'src/page.mjs': 'export const title = 1\n',
    'src/parts/note.mjs': "import { save } from '../vault.mjs'\n", 'src/vault.mjs': 'export const save = 1\n',
    'src/drive.mjs': '', 'src/settings.mjs': '', 'src/portability.mjs': '', 'src/private-data.mjs': '',
    'src/manifest.webmanifest': '{}', 'src/style.css': 'p { color: green }',
  });
  assert.deepEqual([...flows.keys()].sort(), ['src/ai-photos.mjs', 'src/app.mjs', 'src/crop.mjs', 'src/drive.mjs',
    'src/manifest.webmanifest', 'src/parts/note.mjs', 'src/portability.mjs', 'src/private-data.mjs', 'src/settings.mjs', 'src/vault.mjs']);
});

test('fingerprints line breaks but not release text or line-ending style', () => {
  const digest = (path, text) => examine({ [path]: text }).digests.get(path);
  assert.notEqual(digest('src/a.mjs', '// Keep photos out.\nguard()\n'), digest('src/a.mjs', '// Keep photos out. guard()\n'));
  assert.equal(digest('src/a.mjs', 'a\nb\n'), digest('src/a.mjs', 'a\r\nb\r\n'));
  const update = (version, note) => `export const APP_VERSION = '${version}'\nexport const RELEASE_NOTES = [\n  ${note},\n]\n`;
  const first = update('0.1.0', "'One'");
  assert.equal(digest('src/update.mjs', first), digest('src/update.mjs', update('0.2.0', "'Paste from the clipboard.'")));
  assert.notEqual(digest('src/update.mjs', first), digest('src/update.mjs', update('0.1.0', 'fetch(url)')));
  assert.equal(examine({ 'src/update.mjs': update('0.2.0', "'Paste from the clipboard.'") }).signals.size, 0);
});

test('fails when a listed module moves without updating the list', t => {
  const repo = repository(t);
  repo.write('src/drive.mjs', "export const name = 'Drive'\n");
  const listed = repo.commit();
  renameSync(join(repo.root, 'src/drive.mjs'), join(repo.root, 'src/exports.mjs'));
  repo.release();
  repo.update();
  repo.fails(listed, /src\/drive\.mjs moved/);
});

test('keeps an ordinary link a link when its page starts using storage', t => {
  const repo = repository(t);
  repo.write('src/help.html', repo.read('src/help.html') + "<!-- localStorage is explained at https://help.example/storage -->\n");
  repo.release();
  repo.update();
  repo.edit(flows => {
    flows.signals['api localStorage'].disclosure = flows.files['src/help.html'].disclosure = 'This browser remembers the open tab.';
  });
  repo.replace('src/privacy.html', '</body>', '<p>This browser remembers the open tab.</p></body>');
  repo.passes(repo.base);
  repo.write('src/page.mjs', "open('https://help.example/?note=' + note)\n");
  repo.fails(repo.base, /host help\.example.*more than a plain link/);
});

test('allows a plain link outside the policy but never for a contacted host', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "export const guide = 'https://guide.example/start'\n");
  repo.release();
  repo.update();
  repo.edit(flows => { flows.signals['host guide.example'] = { link: 'Opens the guide when tapped.' }; });
  const linked = repo.commit();
  repo.passes(repo.base);
  repo.replace('build.mjs', 'https://api.photos.example', 'https://api.photos.example https://guide.example');
  repo.release('Read the guide without leaving the app.', '0.3.0');
  repo.update();
  repo.edit(flows => { flows.files['build.mjs'].unchanged = 'Lets the guide load inside the app.'; });
  repo.commit();
  repo.fails(linked, /host guide\.example.*link/);
});

test('reports records that no longer match the code or the policy', t => {
  const repo = repository(t);
  repo.write('src/help.html', '<!doctype html><p>Help</p>\n');
  repo.release();
  repo.commit();
  repo.fails(repo.base, /host help\.example.*no longer/);
  repo.edit(flows => { delete flows.signals['host help.example']; });
  repo.commit();
  repo.passes(repo.base);
  repo.replace('src/privacy.html', 'Photos you select go to Photos Example for analysis.', 'We respect you.');
  repo.commit();
  repo.fails(repo.base, /not.*in src\/privacy\.html/i);
  rmSync(join(repo.root, record));
  repo.commit();
  repo.fails(repo.base, /data-flows\.json/);
});

test('follows a renamed file and refuses links', t => {
  const repo = repository(t);
  renameSync(join(repo.root, 'src/provider.mjs'), join(repo.root, 'src/sender.mjs'));
  repo.commit();
  // The renamed module still ships, so it needs a release and a record under its new name.
  repo.fails(repo.base, /src\/sender\.mjs[\s\S]*already published/);
  repo.release();
  repo.edit(flows => {
    flows.files['src/sender.mjs'] = flows.files['src/provider.mjs'];
    delete flows.files['src/provider.mjs'];
  });
  const renamed = repo.commit();
  repo.passes(repo.base);
  renameSync(join(repo.root, 'src/sender.mjs'), join(repo.root, 'src/uploader.mjs'));
  repo.replace('src/uploader.mjs', 'body })', 'body, keepalive })');
  repo.release('Find older photos from the calendar.', '0.3.0');
  repo.update();
  repo.edit(flows => { flows.files['src/uploader.mjs'].disclosure = 'Photos you select go to Photos Example for analysis.'; });
  repo.commit();
  repo.fails(renamed, /src\/uploader\.mjs/);
  symlinkSync('page.mjs', join(repo.root, 'src/link.mjs'));
  repo.commit();
  repo.fails(repo.base, /src\/link\.mjs/);
});
