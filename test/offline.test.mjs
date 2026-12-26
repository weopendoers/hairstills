import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createAppUpdates } from '../src/update.mjs';
import { previewServer } from '../server.mjs';

const source = {
  'index.html': '<!doctype html><link rel="manifest" href="./manifest.webmanifest">',
  'app.mjs': 'export const revision = "first";',
  'style.css': 'body { color: green; }',
  'hair-stills-header.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'hair-stills-icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'guide-long.jpg': 'Fictional hair example',
  'sample-history.jpg': 'Sample history',
  'chat-camera.png': 'Camera artwork',
  'icon-192.png': 'Synthetic icon fixture',
  'icon-512.png': 'Synthetic icon fixture',
  'parts/angled view.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  '.hidden.mjs': 'excluded',
  'scratch.txt': 'excluded',
};

// Stylesheets and pictures are published under a name with a digest of their content.
function published(path, body = source[path]) {
  const digest = createHash('sha256').update(body).digest('hex').slice(0, 12);
  return path.replace(/(\.[a-z]+)$/, '.' + digest + '$1');
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'hair-stills-offline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const src = join(root, 'src');
  const dist = join(root, 'dist');
  await mkdir(join(src, 'parts'), { recursive: true });
  for (const [path, bytes] of Object.entries(source)) await writeFile(join(src, path), bytes);
  for (const path of ['package.json', 'build.mjs', 'src/update.mjs', 'src/sw.js', 'src/manifest.webmanifest']) {
    await copyFile(new URL('../' + path, import.meta.url), join(root, path));
  }
  await writeFile(join(src, 'unlisted.jpg'), 'Do not ship this file.');
  await writeFile(join(root, 'outside.mjs'), 'Fictional content outside src.');
  await symlink('../outside.mjs', join(src, 'linked.mjs'));

  function build() {
    return spawnSync(process.execPath, ['build.mjs'], { cwd: root, encoding: 'utf8' });
  }

  async function readDist(path) {
    return readFile(join(dist, path), 'utf8');
  }

  async function deployment() {
    const { status, stderr } = build();
    assert.equal(status, 0, stderr);
    const paths = (await readdir(dist, { recursive: true })).filter(path =>
      /\.(?:html|mjs|css|jpg|png|svg|webmanifest)$/.test(path));
    const files = new Map();
    for (const path of paths) files.set(path, await readDist(path));
    return { files, worker: await readDist('sw.js'), sums: await readDist('SHA256SUMS') };
  }

  return { src, dist, root, build, deployment, readDist };
}

test('builds the same checksummed shell, deploy headers and relative manifest twice', async t => {
  const { dist, src, build, deployment, readDist } = await fixture(t);
  const first = await deployment();
  await writeFile(join(dist, 'stale.mjs'), 'An old build file.');
  assert.deepEqual(await deployment(), first);
  assert.deepEqual((await readdir(dist)).sort(), [
    'SHA256SUMS', '_headers', 'app.mjs', 'index.html', 'manifest.webmanifest', 'parts', 'sw.js', 'update.mjs',
    ...['chat-camera.png', 'guide-long.jpg', 'hair-stills-header.svg', 'hair-stills-icon.svg',
      'icon-192.png', 'icon-512.png', 'sample-history.jpg', 'style.css'].map(path => published(path)),
  ].sort());

  const checksum = spawnSync('shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: dist, encoding: 'utf8' });
  assert.equal(checksum.status, 0, checksum.stderr);
  assert.match(checksum.stdout, /^sw\.js: OK$/m);
  assert.match(checksum.stdout, /^parts\/angled view\.[0-9a-f]{12}\.svg: OK$/m);

  const manifest = JSON.parse(await readDist('manifest.webmanifest'));
  assert.equal(manifest.name, 'Hair Stills');
  assert.equal(manifest.short_name, 'Hair Stills');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.id, './');
  assert.deepEqual(manifest.icons.map(icon => icon.src),
    ['./' + published('icon-192.png'), './' + published('icon-512.png')]);

  await rm(join(src, 'icon-192.png'));
  const incomplete = build();
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /Missing required PWA asset: src\/icon-192\.png/);
  assert.equal(await readDist('SHA256SUMS'), first.sums);
});

test('a changed stylesheet or picture gets a new address and nothing else moves', async t => {
  const { src, build, deployment } = await fixture(t);
  const page = '<link rel="stylesheet" href="./style.css"><img src="./chat-camera.png">';
  await writeFile(join(src, 'index.html'), page);
  await writeFile(join(src, 'style.css'), 'main { background: url("./guide-long.jpg"); }');
  const links = files => [...files.get('index.html').matchAll(/"\.\/([^"]+)"/g)].map(([, path]) => path);
  const first = (await deployment()).files;
  const [style, camera] = links(first);
  assert.match(style, /^style\.[0-9a-f]{12}\.css$/);
  assert.equal(first.get(style), `main { background: url("./${published('guide-long.jpg')}"); }`);

  await writeFile(join(src, 'style.css'), 'main { color: green; background: url("./guide-long.jpg"); }');
  const second = (await deployment()).files;
  assert.notEqual(links(second)[0], style);
  assert.equal(links(second)[1], camera);
  assert.equal(second.has(style), false);

  // A picture inside a stylesheet changes the address of both.
  await writeFile(join(src, 'guide-long.jpg'), 'A different hair example');
  const third = (await deployment()).files;
  assert.notEqual(links(third)[0], links(second)[0]);
  assert.ok(third.get(links(third)[0]).includes(published('guide-long.jpg', 'A different hair example')));

  await writeFile(join(src, 'index.html'), '<link rel="stylesheet" href="./missing.css">');
  const failure = build();
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /Missing asset \.\/missing\.css in src\/index\.html/);
});

test('the real build links only to files it serves, by content address where Cloudflare caches', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hair-stills-real-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of ['package.json', 'build.mjs']) await copyFile(new URL('../' + path, import.meta.url), join(root, path));
  await cp(new URL('../src/', import.meta.url), join(root, 'src'), { recursive: true });
  const built = spawnSync(process.execPath, ['build.mjs'], { cwd: root, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const dist = join(root, 'dist');
  const paths = (await readdir(dist, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(dist.length + 1));
  const linked = new Set();
  for (const path of paths.filter(path => /\.(?:css|html|mjs|webmanifest)$/.test(path))) {
    const text = await readFile(join(dist, path), 'utf8');
    for (const [, target] of text.matchAll(/["'`(](?:\.\/)?([\w./-]+\.(?:css|jpg|png|svg))["'`)]/g)) {
      if (target === 'x.jpg' || target.startsWith('.')) continue; // File names in code, not links.
      assert.match(target, /\.[0-9a-f]{12}\.\w+$/, path);
      linked.add(target);
    }
  }
  assert.ok(linked.size > 20);
  assert.deepEqual([...linked].sort(), paths.filter(path => /\.(?:css|jpg|png|svg)$/.test(path)).sort());

  const server = await previewServer(dist);
  const { assets } = JSON.parse(/^const manifest = ([\s\S]*?^\});$/m.exec(await readFile(join(dist, 'sw.js'), 'utf8'))[1]);
  for (const target of [...linked].map(path => './' + path)) assert.ok(assets.some(([path]) => path === target), target);
  for (const [path, integrity] of assets) {
    const { status, bytes } = await previewRequest(server, path.slice(1));
    assert.equal(status, 200, path);
    assert.equal('sha256-' + createHash('sha256').update(bytes).digest('base64'), integrity, path);
  }
});

function workerEnvironment() {
  const stored = new Map();
  let files = new Map();
  let online = true;
  const requests = [];

  async function fetchAsset(request) {
    requests.push(request);
    if (!online) throw new Error('Offline');
    const body = files.get(request.url);
    const integrity = body === undefined ? '' : 'sha256-' + createHash('sha256').update(body).digest('base64');
    if (request.integrity !== integrity) throw new Error('Unavailable or changed shell asset');
    return new Response(body);
  }

  const caches = {
    async open(name) {
      if (!stored.has(name)) stored.set(name, new Map());
      const cache = stored.get(name);
      return {
        async match(url) { return cache.get(url)?.clone(); },
        async put(url, response) { cache.set(url, response.clone()); },
      };
    },
    async keys() {
      return [...stored.keys()];
    },
    async delete(name) {
      return stored.delete(name);
    },
    async match(url, { cacheName }) {
      return stored.get(cacheName)?.get(url)?.clone();
    },
  };

  function worker(code, scope, registration = {}) {
    const handlers = new Map();
    let windows = [], activations = 0;
    runInNewContext(code, {
      self: {
        registration: { scope, ...registration },
        clients: { async matchAll() { return typeof windows === 'function' ? windows() : windows; } },
        async skipWaiting() { activations++; },
        addEventListener: (name, handler) => handlers.set(name, handler),
      },
      URL, Request, Response, caches, fetch: fetchAsset, crypto, TextEncoder, btoa, AbortSignal, Date,
    });

    return {
      get activations() { return activations; },
      async activateFrom(source, clients, data = { type: 'hair-stills-activate' }, withPort = true) {
        windows = clients;
        const replies = [];
        let result;
        handlers.get('message')({
          data, source,
          ports: withPort ? [{ postMessage(message) { replies.push(message); } }] : [],
          waitUntil(promise) { result = promise; },
        });
        await result;
        return replies;
      },
      lifecycle(name) {
        let result;
        handlers.get(name)({ waitUntil: promise => { result = promise; } });
        assert.ok(result, `Missing ${name} lifecycle promise`);
        return result;
      },
      request(path, { method = 'GET', mode = 'same-origin', headers, body, clients,
        ids = { replacesClientId: 'main', resultingClientId: 'main' } } = {}) {
        if (clients) windows = clients;
        let result;
        handlers.get('fetch')({
          ...ids, request: { url: new URL(path, scope).href, method, mode, headers: new Headers(headers),
            text: async () => body },
          respondWith: promise => { result = promise.then(response => response.text()); },
        });
        return result;
      },
    };
  }

  return {
    stored, worker, requests,
    deploy(scope, version) {
      // The host redirects index.html to the canonical directory URL.
      files = new Map([...version.files].map(([path, body]) => [
        new URL(path === 'index.html' ? './' : path, scope).href, body,
      ]));
    },
    goOffline() { online = false; },
    goOnline() { online = true; },
  };
}

test('serves an offline subpath, rejects mixed releases and keeps an open tab on its version', async t => {
  const { src, deployment } = await fixture(t);
  const first = await deployment();
  const scope = 'https://fixture.invalid/apps/hair-stills/';
  const { stored, worker, requests, deploy, goOffline, goOnline } = workerEnvironment();

  deploy(scope, first);
  const current = worker(first.worker, scope);
  await current.lifecycle('install');
  await current.lifecycle('activate');
  const [currentCache, choices] = stored.keys();
  const tab = { id: 'main', url: scope, type: 'window' };
  const apply = async candidate => {
    const [info] = await candidate.activateFrom(tab, [tab], { type: 'hair-stills-status' });
    const attempt = crypto.randomUUID();
    assert.deepEqual(await candidate.activateFrom(tab, [tab], {
      type: 'hair-stills-activate', id: info.offered.id, attempt,
    }), ['activating']);
    await candidate.lifecycle('activate');
    await candidate.request('./?hs-switch=' + attempt, { mode: 'navigate' });
  };
  assert.ok(currentCache.startsWith(`hair-stills-shell:${encodeURIComponent(scope)}:`));
  assert.equal(requests.length, first.files.size);
  assert.ok(requests.every(request => request.url.startsWith(scope) && request.cache === 'no-store'));
  assert.ok(requests.some(request => request.url === scope && request.redirect === 'error'));
  assert.ok(requests.every(request => request.url !== new URL('./index.html', scope).href));

  goOffline();
  assert.equal(await current.request('./?display=standalone', { mode: 'navigate' }), source['index.html']);
  assert.equal(await current.request('./index.html', { mode: 'navigate' }), source['index.html']);
  assert.equal(await current.request('./app.mjs'), source['app.mjs']);
  assert.equal(await current.request('./' + published('guide-long.jpg')), source['guide-long.jpg']);
  assert.equal(await current.request('./' + published('hair-stills-header.svg')), source['hair-stills-header.svg']);
  assert.equal(await current.request('./' + published('hair-stills-icon.svg')), source['hair-stills-icon.svg']);
  assert.equal(await current.request('./' + published('parts/angled view.svg')), source['parts/angled view.svg']);
  assert.equal(current.request('./app.mjs?token=fictional'), undefined);
  assert.equal(current.request('./app.mjs', { method: 'POST' }), undefined);
  assert.equal(current.request('./app.mjs', { headers: { Authorization: 'Bearer fictional' } }), undefined);
  assert.equal(current.request('./journal/photo.png'), undefined);
  assert.equal(current.request('https://api.openai.com/v1/responses'), undefined);
  assert.equal(current.request('https://accounts.google.com/o/oauth2/v2/auth'), undefined);
  assert.equal(current.request('blob:https://fixture.invalid/fictional'), undefined);
  assert.equal(current.request('../', { mode: 'navigate' }), undefined);
  assert.equal(requests.length, first.files.size);

  goOnline();
  const secondModule = 'export const revision = "second";';
  await writeFile(join(src, 'app.mjs'), secondModule);
  const second = await deployment();
  assert.notEqual(second.worker, first.worker);

  const waiting = worker(second.worker, scope);
  await assert.rejects(waiting.lifecycle('install'), /changed shell asset/);
  assert.deepEqual([...stored.keys()], [currentCache, choices]);
  assert.equal(await current.request('./app.mjs'), source['app.mjs']);

  const unrelatedScope = 'https://fixture.invalid/apps/other/';
  deploy(unrelatedScope, first);
  const unrelated = worker(first.worker, unrelatedScope);
  await unrelated.lifecycle('install');
  const otherCache = [...stored.keys()].at(-1);

  deploy(scope, second);
  await waiting.lifecycle('install');
  assert.equal(await current.request('./app.mjs'), source['app.mjs']);
  const waitingCache = [...stored.keys()].at(-1);

  await writeFile(join(src, 'app.mjs'), 'export const revision = "third";');
  const third = await deployment();
  deploy(scope, third);
  await worker(third.worker, scope).lifecycle('install');
  const laterCache = [...stored.keys()].at(-1);

  await apply(waiting);
  assert.deepEqual([...stored.keys()], [currentCache, choices, otherCache, waitingCache, laterCache]);
  assert.equal(await waiting.request('./app.mjs'), secondModule);

  const thirdWorker = worker(third.worker, scope);
  await apply(thirdWorker);
  assert.deepEqual([...stored.keys()], [choices, otherCache, waitingCache, laterCache]);

  goOffline();
  const rollback = worker(second.worker, scope);
  await rollback.lifecycle('install');
  await apply(rollback);
  assert.equal(await rollback.request('./app.mjs'), secondModule);
  assert.equal(await thirdWorker.request('./app.mjs'), 'export const revision = "third";');
  goOnline();

  stored.get(waitingCache).delete(new URL('./app.mjs', scope).href);
  await assert.rejects(waiting.request('./app.mjs'), /changed shell asset/);
  assert.equal(stored.get(waitingCache).has(new URL('./app.mjs', scope).href), false);
});

test('grants explicit activation to a sole window in scope', async t => {
  const { deployment } = await fixture(t);
  const { worker: code } = await deployment();
  const scope = 'https://fixture.invalid/apps/hair-stills/';
  const env = workerEnvironment();
  env.deploy(scope, await deployment());
  const waiting = env.worker(code, scope);
  await waiting.lifecycle('install');
  const tab = { id: 'main', url: scope + '?installed=1', type: 'window' };
  const other = { id: 'other', url: scope + 'index.html', type: 'window' };
  const unrelated = { id: 'side', url: 'https://fixture.invalid/apps/another/', type: 'window' };
  assert.deepEqual(await waiting.activateFrom(tab, [tab, other]), ['other-tabs']);
  assert.deepEqual(await waiting.activateFrom(tab, [other]), ['other-tabs']);
  assert.deepEqual(await waiting.activateFrom(unrelated, [unrelated]), []);
  assert.equal(waiting.activations, 0);
  assert.deepEqual(await waiting.activateFrom(tab, [tab, unrelated]), ['activating']);
  assert.equal(waiting.activations, 1);
  await waiting.lifecycle('activate');
  await waiting.request('./', { mode: 'navigate' });
  const [status] = await waiting.activateFrom(tab, [tab], { type: 'hair-stills-status' });
  assert.equal(status.previous, undefined, 'The first upgrade has no verified predecessor');
});

test('first install counts the real app sender once even when only the privacy page is enumerated',async t=>{
  const {deployment}=await fixture(t);
  const files=await deployment();
  const scope='https://fixture.invalid/';
  const env=workerEnvironment();
  env.deploy(scope,files);
  const tab={type:'window',id:'journal',url:scope+'?from=home'};
  const privacy={...tab,id:'policy',url:scope+'privacy'};
  const other={...tab,id:'second',url:scope+'#other'};
  for (const windows of [[],[privacy],[tab,privacy]]){
    const next=env.worker(files.worker,scope);
    await next.lifecycle('install');
    assert.deepEqual(await next.activateFrom(privacy,windows),['unavailable']);
    assert.deepEqual(await next.activateFrom(tab,[...windows,other]),['other-tabs']);
    assert.deepEqual(await next.activateFrom(tab,windows),['activating']);
  }
});

test('standalone repair only updates an early installation from a visible repair page', async t => {
  const { deployment } = await fixture(t);
  const files = await deployment();
  const scope = 'https://fixture.invalid/';
  const env = workerEnvironment();
  env.deploy(scope, files);
  const next = env.worker(files.worker, scope);
  await next.lifecycle('install');
  const repair = { type: 'window', id: 'repair', url: scope + 'update', visibilityState: 'visible' };
  const tab = { ...repair, id: 'journal', url: scope };
  const hidden = { ...tab, visibilityState: 'hidden', focused: false };
  const action = { type: 'hair-stills-install' };
  const inspect = { type: 'hair-stills-install-info' };
  const [info] = await next.activateFrom(repair, [repair, hidden], inspect);
  assert.equal(info.first, true);
  assert.equal(info.hidden, 1);
  assert.equal(info.visible, 0);
  assert.deepEqual(await next.activateFrom(tab, [], action), ['unavailable']);
  assert.deepEqual(await next.activateFrom({ ...repair, visibilityState: 'hidden' }, [], action), ['unavailable']);
  for (const blocked of [tab, { ...hidden, focused: true }, { ...hidden, focused: undefined }]) {
    assert.deepEqual(await next.activateFrom(repair, [repair, blocked], action), ['other-tabs']);
  }
  assert.equal(next.activations, 0);
  assert.deepEqual(await next.activateFrom(repair, [repair, hidden], action), ['activating']);
  await next.lifecycle('activate');
  assert.equal((await next.activateFrom(repair, [], inspect))[0].first, false);
  assert.deepEqual(await next.activateFrom(repair, [], action), ['unavailable']);
  assert.equal(next.activations, 1);
});

test('a stored selection requires an explicit switch with the current offer', async t => {
  const { scope, offered, current, message, second: candidate } = await pair(t);
  const tab = { id: 'main', type: 'window', url: scope };
  assert.deepEqual(await candidate.activateFrom(tab, [tab], {type:'obsolete-activate'}), []);
  assert.deepEqual(await candidate.activateFrom(tab, [tab], { type: 'hair-stills-activate' }), ['unavailable']);
  assert.equal(candidate.activations, 0);
  assert.equal((await message(candidate, 'status')).current.id, current.id);
  assert.equal(await message(candidate, 'activate', offered.id), 'activating');
  assert.equal(candidate.activations, 1);
});

function previewRequest(server, url, method = 'GET') {
  return new Promise(resolve => {
    let status;
    let headers;
    server.emit('request', { method, url }, {
      writeHead(code, fields) {
        status = code;
        headers = fields;
      },
      end(bytes) {
        resolve({ status, headers, bytes, body: bytes?.toString() });
      },
    });
  });
}

test('preview serves dist and enforces matching headers at root and subpath', async t => {
  const { dist, root, src, deployment, readDist } = await fixture(t);
  const privacySource = new URL('../src/privacy.html', import.meta.url);
  await copyFile(privacySource, join(src, 'privacy.html'));
  await deployment();
  const server = await previewServer(dist);
  const subpath = await previewServer(dist, '/apps/hair-stills/');
  const page = await previewRequest(server, '/');
  assert.equal(page.status, 200);
  assert.equal(page.body, source['index.html']);
  assert.equal(page.headers['Cross-Origin-Opener-Policy'], 'same-origin');

  const csp = page.headers['Content-Security-Policy'];
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /style-src [^;]*'unsafe-inline'/);
  assert.match(csp, /img-src 'self' blob: data:;/);
  assert.match(csp, /media-src 'self' blob:;/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.openai\.com https:\/\/www\.googleapis\.com;/);
  const headers = await readDist('_headers');
  assert.match(headers, /^\/\*\n(?:  [^\n]+\n)*  Cache-Control: no-cache, no-transform$/m);
  for (const [name, value] of Object.entries(page.headers)) {
    if (name.startsWith('Content-') && name !== 'Content-Security-Policy') continue;
    assert.ok(headers.includes(`  ${name}: ${value}\n`));
  }
  assert.match(headers, /^\/\*\.mjs\n  Content-Type: text\/javascript; charset=utf-8$/m);

  const privacy = await previewRequest(server, '/privacy');
  assert.equal(privacy.status, 200);
  assert.equal(privacy.headers['Cache-Control'], 'no-cache, no-transform');
  assert.equal(privacy.body.replaceAll(/\.[0-9a-f]{12}(?=\.(?:css|svg)")/g, ''), await readFile(privacySource, 'utf8'));

  const redirect = await previewRequest(subpath, '/apps/hair-stills?install=1');
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.Location, '/apps/hair-stills/?install=1');
  assert.equal((await previewRequest(subpath, '/apps/hair-stills/')).body, source['index.html']);

  const worker = await previewRequest(subpath, '/apps/hair-stills/sw.js', 'HEAD');
  assert.equal(worker.status, 200);
  assert.equal(worker.headers['Content-Type'], 'text/javascript; charset=utf-8');
  assert.equal(worker.headers['Cache-Control'], 'no-cache, no-transform');
  assert.equal(worker.body, undefined);
  const module = await previewRequest(subpath, '/apps/hair-stills/app.mjs');
  assert.equal(module.status, 200);
  assert.equal(module.body, source['app.mjs']);
  assert.equal(module.headers['Content-Type'], 'text/javascript; charset=utf-8');

  await symlink(join(root, 'outside.mjs'), join(dist, 'linked.mjs'));
  for (const path of ['/src/app.mjs', '/outside.mjs', '/%2e%2e%2foutside.mjs', '/linked.mjs', '/_headers', '/foo.js']) {
    assert.equal((await previewRequest(server, path)).status, 404, path);
  }
  assert.equal((await previewRequest(subpath, '/sw.js')).status, 404);
  assert.equal((await previewRequest(server, '/', 'POST')).status, 405);
});

test('version errors leave the last successful build intact', async t => {
  const { deployment, root, src, build, readDist } = await fixture(t);
  const first = await deployment();
  for (const version of ['1.0', '0.9.9']) {
    await writeFile(join(root, 'package.json'), JSON.stringify({ version, type: 'module' }));
    if (version === '1.0') await writeFile(join(src, 'update.mjs'), "export const APP_VERSION = '1.0'\n");
    const failure = build();
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /same version/);
    assert.equal(await readDist('SHA256SUMS'), first.sums);
  }
});

async function pair(t, legacy = false, fromVersion, toVersion, plainNames) {
  const { src, deployment, root } = await fixture(t);
  const builder = join(root, 'build.mjs');
  const currentBuilder = await readFile(builder, 'utf8');
  if (legacy || fromVersion) {
    let firstBuilder = currentBuilder;
    if (legacy) firstBuilder = firstBuilder.replace('compatibility: 3', 'compatibility: ' + legacy);
    if (fromVersion) firstBuilder = firstBuilder.replace('appVersion, assets,', 'appVersion: ' + JSON.stringify(fromVersion) + ', assets,');
    // Releases up to 0.13.5 published every file under its source name.
    if (plainNames) firstBuilder = firstBuilder.replace('  nameByContent(output);\n', '');
    await writeFile(builder, firstBuilder);
  }
  const env = workerEnvironment();
  const scope = 'https://fixture.invalid/updates/';
  const tab = { id: 'main', url: scope, type: 'window' };
  const attempt = crypto.randomUUID();
  function message(worker, type, id, token = attempt) {
    return worker.activateFrom(tab, [tab], { type: 'hair-stills-' + type, id, attempt: token }).then(([value]) => value);
  }
  async function install(registration) {
    const release = await deployment();
    env.deploy(scope, release);
    const worker = env.worker(release.worker, scope, registration);
    await worker.lifecycle('install');
    return worker;
  }
  const firstRelease = await deployment();
  const first = await install();
  await first.lifecycle('activate');
  if (legacy || fromVersion || toVersion) {
    await writeFile(builder, toVersion ?
      currentBuilder.replace('appVersion, assets,', 'appVersion: ' + JSON.stringify(toVersion) + ', assets,') : currentBuilder);
  }
  const nextCode = 'export const revision = "new";';
  await writeFile(join(src, 'app.mjs'), nextCode);
  await writeFile(join(src, 'parts/new.mjs'), 'export default 1;');
  await writeFile(join(src, 'parts/new.css'), 'p { color: green; }');
  const second = await install({ active: { state: 'activated' }, waiting: { state: 'installed' } });
  const { current, offered } = await message(second, 'status');
  const cache = id => env.stored.get('hair-stills-shell:' + encodeURIComponent(scope) + ':' + id);
  return {
    env, scope, message, first, second, current, offered, cache, nextCode, root, install, attempt, firstRelease,
    settings: env.stored.get('hair-stills-updates:' + encodeURIComponent(scope)),
    open: token => second.request(token ? './?hs-switch=' + token : './', { mode: 'navigate' }),
  };
}

test('closing tabs keeps the chosen build until explicit selection and permits verified offline rollback', async t => {
  const { env, message, first, second, current, offered, cache, nextCode, open, attempt } = await pair(t);
  env.goOffline();
  assert.equal(current.version, offered.version);
  assert.notEqual(current.id, offered.id);
  await second.lifecycle('activate');
  await open();
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
  assert.equal(await message(second, 'activate', current.id), 'unavailable');
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
  await open(attempt);
  assert.equal(await second.request('./app.mjs'), nextCode);
  assert.equal(await second.request('./parts/new.mjs'), 'export default 1;');
  assert.equal(await second.request('./' + published('parts/new.css', 'p { color: green; }')), 'p { color: green; }');
  assert.equal(await first.request('./app.mjs'), source['app.mjs']);
  assert.equal((await message(second, 'status')).previous.id, current.id);
  assert.equal(await message(second, 'rollback', current.id), 'reload');
  await open(attempt);
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
  assert.ok(cache(offered.id));
});

test('an installed 0.13.5 moves to content addresses, starts offline and rolls back', async t => {
  const { env, message, first, second, current, offered, open, attempt } = await pair(t, false, '0.13.5', '0.14.0', true);
  assert.deepEqual([current.version, offered.version], ['0.13.5', '0.14.0']);
  // The open journal stays on its own files until the person updates.
  assert.equal(await first.request('./style.css'), source['style.css']);
  assert.equal(await message(second, 'activate', offered.id), 'activating');
  await second.lifecycle('activate');
  env.goOffline();
  await open(attempt);
  assert.equal(await second.request('./' + published('style.css')), source['style.css']);
  assert.equal(second.request('./style.css'), undefined, 'the old name is not part of the new release');
  assert.equal((await message(second, 'status')).previous.version, '0.13.5');

  assert.equal(await message(second, 'rollback', current.id), 'reload');
  await open(attempt);
  assert.equal(await second.request('./style.css'), source['style.css']);
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
});

test('an installed 0.21.1 is offered 1.0.0, updates, rolls back and is offered it again', async t => {
  const { env, scope, message, second, open, attempt } = await pair(t, false, '0.21.1', '1.0.0');
  // What a page of 0.21.1 accepts and asks. That page cannot change any more.
  const accepted = build => /^[a-f0-9]{64}$/.test(build?.id) && /^0\.\d+\.\d+$/.test(build.version);
  const tab = { id: 'main', url: scope, type: 'window' };
  const newPage = async () => (await second.activateFrom(tab, [tab], { type: 'hair-stills-status', anyVersion: true }))[0];
  const seen = await message(second, 'status');
  assert.ok(accepted(seen.current) && accepted(seen.offered) && seen.updateReady);
  assert.deepEqual([seen.current.version, seen.offered.version], ['0.21.1', '0.100.0']);
  assert.equal(await message(second, 'activate', seen.offered.id), 'activating');
  await second.lifecycle('activate');
  env.goOffline();
  await open(attempt);
  const after = await newPage();
  assert.deepEqual([after.current.version, after.previous.version], ['1.0.0', '0.21.1']);
  assert.equal(after.current.id, seen.offered.id);

  assert.equal(await message(second, 'rollback', after.previous.id), 'reload');
  await open(attempt);
  const back = await message(second, 'status');
  assert.ok(accepted(back.current) && accepted(back.offered) && back.updateReady);
  assert.equal(back.current.version, '0.21.1');
  assert.equal(await message(second, 'activate', back.offered.id), 'reload');
  await open(attempt);
  assert.equal((await newPage()).current.version, '1.0.0');
});

test('detects tampering before switching, repairs exact bytes and recovers a complete prior shell offline', async t => {
  const { env, scope, second, offered, current, cache, message, open, nextCode, attempt } = await pair(t);
  await second.lifecycle('activate');
  const url = scope + 'app.mjs';
  cache(offered.id).set(url, new Response('wrong code'));
  assert.equal(await message(second, 'activate', offered.id), 'damaged');
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
  assert.equal((await message(second, 'verify')).updateReady, true);
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  await open(attempt);
  cache(offered.id).set(url, new Response('wrong code'));
  assert.equal((await message(second, 'status')).offlineReady, false);
  assert.equal((await message(second, 'verify')).offlineReady, true);
  assert.equal(await second.request('./app.mjs'), nextCode);

  env.goOffline();
  cache(offered.id).delete(url);
  await open();
  const recovered = await message(second, 'status');
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.previous, undefined);
  assert.equal(recovered.previousReady, false);
  assert.equal(recovered.updateReady, false);
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
  assert.equal((await message(second, 'status')).current.id, current.id);
  assert.equal(await message(second, 'rollback', offered.id), 'damaged');
});

for (const prior of [1, 2]) test('format 3 keeps format ' + prior + ' until explicit upgrade and then excludes it from rollback and repair', async t => {
  const { env, scope, settings, current, offered, second, firstRelease, cache, message, open, nextCode, attempt } = await pair(t, prior);
  const marker = scope + '.offline-format';
  const selection = scope + '.offline-selection';
  const legacy = (await settings.get(selection).clone().json()).current;
  assert.equal(legacy.manifest.compatibility, prior);
  // Installations older than the independent marker keep their original selection.
  if (prior === 1) settings.delete(marker);
  await second.lifecycle('activate');
  env.goOffline();
  assert.equal(await settings.get(marker).clone().text(), String(prior));
  assert.equal((await message(second, 'status')).current.id, current.id);
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  await message(second, 'cancel');
  await open(attempt);
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
  const url = scope + 'app.mjs';
  const good = cache(offered.id).get(url);
  cache(offered.id).delete(url);
  assert.equal(await message(second, 'activate', offered.id), 'damaged');
  assert.equal(await settings.get(marker).clone().text(), String(prior));
  cache(offered.id).set(url, good);
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  await open(attempt);
  assert.equal(await second.request('./app.mjs'), nextCode);
  assert.equal(await settings.get(marker).clone().text(), '3');
  const upgraded = await settings.get(selection).clone().json();
  assert.equal(upgraded.current.version, offered.id);
  assert.equal(upgraded.previous, undefined);
  assert.ok(cache(current.id));
  await assert.rejects(env.worker(firstRelease.worker, scope).lifecycle('install'), /Different journal format/);
  // Even an otherwise valid stale reference must not allow a manual or automatic downgrade.
  settings.set(selection, Response.json({ ...upgraded, previous: legacy }));
  assert.equal((await message(second, 'verify')).previous, undefined);
  assert.equal(await message(second, 'rollback', current.id), 'unavailable');
  cache(offered.id).delete(url);
  assert.match(await open(), /Keep your browser data/);
  assert.equal((await message(second, 'status')).current.id, offered.id);
});

for (const failure of ['.offline-format', '.offline-selection']) {
  test('interrupted format upgrade at ' + failure + ' preserves a safe retry', async t => {
    const { env, scope, settings, current, offered, second, message, open, nextCode, attempt } = await pair(t, 1);
    const selection = scope + '.offline-selection';
    const marker = scope + '.offline-format';
    const originalSet = settings.set;
    assert.equal(await message(second, 'activate', offered.id), 'activating');
    await second.lifecycle('activate');
    const before = await settings.get(selection).clone().text();
    settings.set = function (url, response) {
      if (url === scope + failure) throw Error('Simulated interrupted cache write');
      return originalSet.call(this, url, response);
    };
    env.goOffline();
    const page = await open(attempt);
    assert.match(page, /Keep your browser data/);
    settings.set = originalSet;
    assert.equal(await settings.get(selection).clone().text(), before);
    if (failure === '.offline-format') {
      assert.equal(await settings.get(marker).clone().text(), '1');
      assert.equal((await message(second, 'status')).current.id, current.id);
      await open();
      assert.equal(await second.request('./app.mjs'), source['app.mjs']);
      assert.equal(await message(second, 'activate', offered.id), 'reload');
      await open(attempt);
    } else {
      assert.equal(await settings.get(marker).clone().text(), '3');
      assert.equal(await message(second, 'status'), 'unavailable');
      const nextPage = await open();
      assert.match(nextPage, /Keep your browser data/);
      assert.equal(await settings.get(selection).clone().text(), before);
      assert.equal(await recoveryAction(nextPage)(second), source['index.html']);
    }
    assert.equal(await settings.get(marker).clone().text(), '3');
    assert.equal((await message(second, 'status')).current.id, offered.id);
    assert.equal(await second.request('./app.mjs'), nextCode);
  });
}

test('a different compatibility number blocks installation even when the app version is identical', async t => {
  const { second, root, install } = await pair(t);
  const path = join(root, 'build.mjs');
  await writeFile(path, (await readFile(path, 'utf8')).replace('compatibility: 3', 'compatibility: 4'));
  await assert.rejects(install(), /Different journal format/);
  await second.lifecycle('activate');
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
});

// Keep one-time values out of assertion diagnostics.
function recoveryAction(page) {
  const path = /<form method="post" action="(\.\/\?recover=[a-f0-9]{64})"/.exec(page)?.[1];
  const proof = /name="proof" value="([a-f0-9-]{36})"/.exec(page)?.[1];
  assert.ok(path && proof, 'Expected an explicit recovery form');
  return (worker, options = {}) => worker.request(path, {
    mode: 'navigate', method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'proof=' + proof, ...options,
  });
}

test('a failed offline launch preserves the selection until recovery verifies a downloaded build', async t => {
  const { env, scope, second, offered, current, cache, message, nextCode } = await pair(t);
  await second.lifecycle('activate');
  env.goOffline();
  cache(current.id).delete(scope + 'app.mjs');
  const recovery = await second.request('./', { mode: 'navigate', ids: { resultingClientId: 'recovery' } });
  assert.ok(recovery.includes('Keep your browser data'));
  assert.equal((await message(second, 'status')).current.id, current.id);
  const tab = { id: 'recovery', type: 'window', url: scope };
  await recoveryAction(recovery)(second, { clients: [tab], ids: { resultingClientId: 'next' } });
  assert.equal(await second.request('./app.mjs'), nextCode);
  assert.equal((await message(second, 'status')).current.id, offered.id);
});

for (const damage of ['invalid JSON', 'wrong digest']) {
  test(`a corrective build can recover a selection with ${damage} only after explicit verification`, async t => {
    const { scope, settings, install, env, cache, current, offered, message, root } = await pair(t);
    const url = scope + '.offline-selection';
    const saved = await settings.get(url).clone().json();
    saved.current.version = 'f'.repeat(64);
    const broken = damage === 'invalid JSON' ? '{' : JSON.stringify(saved);
    settings.set(url, new Response(broken));
    if (damage === 'invalid JSON') settings.delete(scope + '.offline-format'); // Pre-marker install.
    await writeFile(join(root, 'src/app.mjs'), 'export const revision = "corrective";');
    const corrective = await install();
    const replacement = [...env.stored.keys()].at(-1).split(':').at(-1);
    assert.notEqual(replacement, offered.id);
    await corrective.lifecycle('activate');
    const visit = query => corrective.request('./' + query, { mode: 'navigate' });
    const recover = recoveryAction(await visit(''));
    assert.ok(cache(current.id));
    assert.equal(await settings.get(url).clone().text(), broken);
    const code = cache(replacement).get(scope + 'app.mjs');
    cache(replacement).delete(scope + 'app.mjs');
    env.goOffline();
    const retry = recoveryAction(await recover(corrective));
    assert.equal(await settings.get(url).clone().text(), broken);
    cache(replacement).set(scope + 'app.mjs', code);
    assert.ok(await retry(corrective) === source['index.html']);
    assert.ok(await visit('') === source['index.html']);
    assert.equal((await message(corrective, 'status')).current.id, replacement);
    assert.equal(await settings.get(scope + '.offline-format').clone().text(), '3');
  });
}

test('a sole recovery page can explicitly repair without replacesClientId, never by ordinary navigation', async t => {
  const { second, scope, settings, offered, env, message } = await pair(t);
  await second.lifecycle('activate');
  env.goOffline();
  const stateURL = scope + '.offline-selection';
  settings.set(stateURL, new Response('{'));
  const tab = { id: 'recovery', url: scope, type: 'window' };
  const open = path => second.request(path, {
    mode: 'navigate', clients: [{ ...tab, id: 'outgoing' }], ids: { resultingClientId: tab.id },
  });
  await open('./');
  await open('./?recover=' + offered.id);
  assert.equal(await settings.get(stateURL).clone().text(), '{');
  const recover = recoveryAction(await open('./'));
  const options = { clients: [tab], ids: { resultingClientId: 'opened' } };
  assert.ok(await recover(second, options) === source['index.html']);
  assert.equal((await message(second, 'status')).current.id, offered.id);
  settings.set(stateURL, new Response('{'));
  await recover(second, options);
  assert.equal(await settings.get(stateURL).clone().text(), '{', 'The successful action was already consumed');
});

test('recovery rejects stale, forged and cross-window attempts without replacing damaged metadata', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { second, scope, settings, env } = await pair(t);
  await second.lifecycle('activate');
  env.goOffline();
  const stateURL = scope + '.offline-selection';
  settings.set(stateURL, new Response('{'));
  const tab = { id: 'recovery', type: 'window', url: scope };
  const other = { ...tab, id: 'other' };
  const open = ids => second.request('./', { mode: 'navigate', clients: [tab], ids });
  const ids = { resultingClientId: tab.id };
  let checks = 0;
  for (const options of [
    { clients: () => ++checks === 1 ? [tab] : [tab, other] },
    { clients: [] }, { clients: [other] }, { clients: [tab, other] },
    { clients: [{ ...tab, url: 'https://fixture.invalid/elsewhere/' }] },
    { ids: { clientId: other.id } }, { ids: { replacesClientId: other.id } },
    { body: 'proof=wrong' }, { headers: { 'Content-Type': 'text/plain' } }, { expired: true }, { reopened: true },
  ]) {
    const recover = recoveryAction(await open(ids));
    if (options.expired) t.mock.timers.tick(61000);
    if (options.reopened) await open(ids);
    await recover(second, { ids: {}, clients: [tab], ...options });
    assert.equal(await settings.get(stateURL).clone().text(), '{');
    await recover(second, { ids: {}, clients: [tab] });
    assert.equal(await settings.get(stateURL).clone().text(), '{', 'A rejected action cannot be replayed');
  }
  assert.ok(!(await open({})).includes('<form'), 'No challenge without a resulting client');
});

test('a damaged selection cannot bypass a known different journal format', async t => {
  const { settings, scope, second, offered, install } = await pair(t);
  settings.set(scope + '.offline-selection', new Response('{'));
  settings.set(scope + '.offline-format', new Response('4'));
  await assert.rejects(install(), /Different journal format/);
  const page = await second.request('./?recover=' + offered.id, { mode: 'navigate' });
  assert.ok(page.includes('different journal format'));
  assert.ok(!page.includes('<form'));
  assert.equal(await settings.get(scope + '.offline-selection').clone().text(), '{');
});

test('only the matching, uncancelled navigation can commit a prepared switch', async t => {
  const { second, message, current, offered, attempt, open, scope, settings } = await pair(t);
  assert.equal(await message(second, 'activate', offered.id), 'activating');
  await second.lifecycle('activate');
  assert.equal((await settings.get(scope + '.offline-selection').clone().json()).plan, undefined);
  // A late task, a lost cancellation, or an ordinary restart must leave the old choice intact.
  await open();
  await open(attempt);
  assert.equal((await message(second, 'status')).current.id, current.id);
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  await message(second, 'cancel');
  await open(attempt);
  assert.equal((await message(second, 'status')).current.id, current.id);
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  await open(crypto.randomUUID());
  assert.equal((await message(second, 'status')).current.id, current.id);
  const next = crypto.randomUUID();
  assert.equal(await message(second, 'activate', offered.id, next), 'reload');
  await message(second, 'cancel'); // A stale cancellation cannot cancel a later retry.
  await open(next);
  assert.equal((await message(second, 'status')).current.id, offered.id);
  assert.equal(await message(second, 'rollback', current.id), 'reload');
  await open();
  assert.equal((await message(second, 'status')).current.id, offered.id);
});

test('only an unchanged background window can stay open during a same-version fix', async t => {
  for (const legacy of [false, 1, 2]) {
    const { scope, second, offered, current, message } = await pair(t, legacy);
    await second.lifecycle('activate');
    const main = { type: 'window', url: scope, id: 'main', visibilityState: 'visible' };
    const idle = { ...main, id: 'idle', visibilityState: 'hidden', focused: false };
    let checks = 0;
    const changes = () => [main, ++checks === 1 ? idle : { ...idle, visibilityState: 'visible' }];
    for (const other of [changes, { ...idle, focused: true }, { ...idle, id: 'new' }, idle]) {
      const attempt = crypto.randomUUID();
      const action = { type: 'hair-stills-activate', id: offered.id, attempt };
      assert.deepEqual(await second.activateFrom(main, [main, idle], action), [legacy ? 'other-tabs' : 'reload']);
      await second.request('./?hs-switch=' + attempt, { mode: 'navigate', clients: other === changes ? changes : [main, other] });
      const expected = other === idle && !legacy ? offered : current;
      assert.equal((await message(second, 'status')).current.id, expected.id);
    }
    if (!legacy) assert.deepEqual(await second.activateFrom(main, [main, idle], {
      type: 'hair-stills-rollback', id: current.id, attempt: crypto.randomUUID(),
    }), ['other-tabs']);
  }
});

test('only same-version fixes in the current format tolerate a retained idle client', async t => {
  for (const [from, to, legacy, permitted] of [
    ['0.1.0', '0.9.0', 1, false], ['0.8.0', '0.9.0', 2, false],
    ['0.9.0', '0.9.0', false, true], ['0.9.0', '0.10.0', false, false],
  ]) {
    const { scope, second, offered, current, message, env, nextCode } = await pair(t, legacy, from, to);
    assert.equal(current.version, from);
    assert.equal(offered.version, to);
    const main = { type: 'window', url: scope, id: 'main', visibilityState: 'visible' };
    const idle = { ...main, id: 'idle', visibilityState: 'hidden', focused: false };
    const action = { type: 'hair-stills-activate', id: offered.id, attempt: crypto.randomUUID() };
    for (const other of [{ ...idle, focused: true }, { ...idle, visibilityState: 'visible' }]) {
      assert.deepEqual(await second.activateFrom(main, [main, other], action), ['other-tabs']);
    }
    env.goOffline();
    assert.deepEqual(await second.activateFrom(main, [main, idle], action), [permitted ? 'activating' : 'other-tabs']);
    if (!permitted) continue;
    await second.lifecycle('activate');
    await second.request('./?hs-switch=' + action.attempt, { mode: 'navigate', clients: [main, idle] });
    assert.equal((await message(second, 'status')).current.id, offered.id);
    assert.equal(await second.request('./app.mjs'), nextCode);
    assert.deepEqual(await second.activateFrom(main, [main, idle], {
      type: 'hair-stills-rollback', id: current.id, attempt: crypto.randomUUID(),
    }), ['other-tabs']);
  }
});

test('a confirmed reload can replace its sole source when replacesClientId is unavailable', async t => {
  const { second, message, current, offered, nextCode, attempt, env } = await pair(t);
  env.goOffline();
  assert.equal(await message(second, 'activate', offered.id), 'activating');
  await second.lifecycle('activate');
  await second.request('./?hs-switch=' + attempt, { mode: 'navigate', ids: { resultingClientId: 'new' } });
  assert.equal(await second.request('./app.mjs'), nextCode);
  assert.equal((await message(second, 'status')).current.id, offered.id);
  const retry = crypto.randomUUID();
  assert.equal(await message(second, 'rollback', current.id, retry), 'reload');
  await second.request('./?hs-switch=' + retry, { mode: 'navigate', ids: { replacesClientId: '', clientId: '' } });
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
});

test('a missing replacement ID cannot authorize a different tab or replay a switch', async t => {
  const { second, message, current, offered, scope } = await pair(t);
  await second.lifecycle('activate');
  const tab = { id: 'main', type: 'window', url: scope };
  const other = { ...tab, id: 'other' };
  for (const [clients, ids, wrongAttempt] of [
    [[], {}], [[tab, other], {}], [[other], {}], [[other], { resultingClientId: 'other' }],
    [[tab], { clientId: 'other' }], [[tab], { replacesClientId: 'other' }],
    [[tab], {}, true],
  ]) {
    const attempt = crypto.randomUUID();
    assert.equal(await message(second, 'activate', offered.id, attempt), 'reload');
    await second.request('./?hs-switch=' + (wrongAttempt ? crypto.randomUUID() : attempt),
      { mode: 'navigate', clients, ids });
    assert.equal((await message(second, 'status')).current.id, current.id);
    await second.request('./?hs-switch=' + attempt, { mode: 'navigate', clients: [tab], ids: {} });
    assert.equal((await message(second, 'status')).current.id, current.id);
  }
});

test('verify repairs the previous build separately from the selected and offered builds', async t => {
  const { second, current, offered, message, open, attempt, cache, scope, root, install, env, firstRelease } = await pair(t);
  await second.lifecycle('activate');
  assert.equal(await message(second, 'activate', offered.id), 'reload');
  await open(attempt);
  await writeFile(join(root, 'src/app.mjs'), 'export const revision = "third";');
  const third = await install();
  cache(current.id).delete(scope + 'app.mjs');
  const damaged = await message(third, 'verify');
  assert.equal(damaged.current.id, offered.id);
  assert.notEqual(damaged.offered.id, offered.id);
  assert.equal(damaged.offlineReady, true);
  assert.equal(damaged.updateReady, true);
  assert.equal(damaged.previousReady, false);
  assert.equal(damaged.previous, undefined);
  env.deploy(scope, firstRelease);
  const repaired = await message(third, 'verify');
  assert.equal(repaired.previousReady, true);
  assert.equal(repaired.previous.id, current.id);
  env.goOffline();
  assert.equal(await message(second, 'rollback', current.id), 'reload');
  await open(attempt);
  assert.equal(await second.request('./app.mjs'), source['app.mjs']);
});

test('a late task and skip survive a normal reopen, then an explicit retry switches once', { timeout: 3000 }, async t => {
  const { scope, second, offered, current, message } = await pair(t);
  await second.lifecycle('activate');
  const tab = { id: 'main', url: scope, type: 'window' };
  const worker = Object.assign(new EventTarget(), {
    async postMessage(data, [port] = []) {
      const [reply] = await second.activateFrom(tab, [tab], data);
      port?.postMessage(reply);
      port?.close();
    },
  });
  const registration = Object.assign(new EventTarget(), { active: worker, scope, async update() {} });
  const workers = Object.assign(new EventTarget(), { controller: worker, async register() { return registration; } });
  const page = { location: { href: scope }, history: {
    replaceState(state, title, url) { page.location.href = url.href; },
  } };
  const blocked = Promise.withResolvers();
  const reloaded = Promise.withResolvers();
  let busy = false, reloads = 0;
  const updates = createAppUpdates({
    workers, page, blocked: () => busy ? 'Busy' : '',
    publish(state) { if (state.status === 'Busy') blocked.resolve(); },
    reload() { reloads++; reloaded.resolve(); },
  });
  await updates.check();
  updates.updateNow();
  busy = true;
  await blocked.promise;
  updates.skip();
  assert.equal(reloads, 0);
  assert.equal(page.location.href, scope);
  await second.request(scope, { mode: 'navigate' });
  assert.equal((await message(second, 'status')).current.id, current.id);
  busy = false;
  await updates.check({ manual: true });
  updates.updateNow();
  await reloaded.promise;
  assert.equal(reloads, 1);
  await second.request(page.location.href, { mode: 'navigate' });
  assert.equal((await message(second, 'status')).current.id, offered.id);
  createAppUpdates({ page });
  assert.equal(page.location.href, scope);
});
