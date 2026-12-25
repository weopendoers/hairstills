import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { previewServer } from '../server.mjs';

const source = {
  'index.html': '<!doctype html><link rel="manifest" href="./manifest.webmanifest">',
  'app.mjs': 'export const revision = "first";',
  'style.css': 'body { color: green; }',
  'hair-stills-header.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'hair-stills-icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'icon-192.png': 'Synthetic icon fixture',
  'icon-512.png': 'Synthetic icon fixture',
  'parts/angled view.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  '.hidden.mjs': 'excluded',
  'scratch.txt': 'excluded',
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'hair-stills-offline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const src = join(root, 'src');
  const dist = join(root, 'dist');
  await mkdir(join(src, 'parts'), { recursive: true });
  for (const [path, bytes] of Object.entries(source)) await writeFile(join(src, path), bytes);
  for (const path of ['build.mjs', 'src/sw.js', 'src/manifest.webmanifest']) {
    await copyFile(new URL('../' + path, import.meta.url), join(root, path));
  }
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
    const paths = Object.keys(source).filter(path => !path.startsWith('.') && !path.endsWith('.txt'));
    paths.push('manifest.webmanifest');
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
    'SHA256SUMS', '_headers', 'app.mjs', 'hair-stills-header.svg', 'hair-stills-icon.svg', 'icon-192.png', 'icon-512.png',
    'index.html', 'manifest.webmanifest', 'parts', 'style.css', 'sw.js',
  ]);

  const checksum = spawnSync('shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: dist, encoding: 'utf8' });
  assert.equal(checksum.status, 0, checksum.stderr);
  assert.match(checksum.stdout, /^sw\.js: OK$/m);
  assert.match(checksum.stdout, /^parts\/angled view\.svg: OK$/m);

  const manifest = JSON.parse(await readDist('manifest.webmanifest'));
  assert.equal(manifest.name, 'Hair Stills');
  assert.equal(manifest.short_name, 'Hair Stills');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.id, './');
  assert.deepEqual(manifest.icons.map(icon => icon.src), ['./icon-192.png', './icon-512.png']);

  await rm(join(src, 'icon-192.png'));
  const incomplete = build();
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /Missing required PWA asset: src\/icon-192\.png/);
  assert.equal(await readDist('SHA256SUMS'), first.sums);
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
    return body;
  }

  const caches = {
    async open(name) {
      if (!stored.has(name)) stored.set(name, new Map());
      const cache = stored.get(name);
      return {
        async match(url) { return cache.get(url); },
        async addAll(entries) {
          const responses = await Promise.all([...entries].map(fetchAsset));
          for (const [index, entry] of entries.entries()) cache.set(entry.url, responses[index]);
        },
      };
    },
    async keys() {
      return [...stored.keys()];
    },
    async delete(name) {
      return stored.delete(name);
    },
    async match(url, { cacheName }) {
      return stored.get(cacheName)?.get(url);
    },
  };

  function worker(code, scope) {
    const handlers = new Map();
    let windows = [], activations = 0;
    runInNewContext(code, {
      self: {
        registration: { scope },
        clients: { async matchAll() { return windows; } },
        async skipWaiting() { activations++; },
        addEventListener: (name, handler) => handlers.set(name, handler),
      },
      URL, Request, caches, fetch: fetchAsset,
    });

    return {
      get activations() { return activations; },
      async activateFrom(source, clients) {
        windows = clients;
        const replies = [];
        let result;
        handlers.get('message')({
          data: { type: 'hair-stills-activate' }, source,
          ports: [{ postMessage(message) { replies.push(message); } }],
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
      request(path, { method = 'GET', mode = 'same-origin', headers } = {}) {
        let result;
        handlers.get('fetch')({
          request: { url: new URL(path, scope).href, method, mode, headers: new Headers(headers) },
          respondWith: promise => { result = promise; },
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
  const [currentCache] = stored.keys();
  assert.ok(currentCache.startsWith(`hair-stills-shell:${encodeURIComponent(scope)}:`));
  assert.equal(requests.length, first.files.size);
  assert.ok(requests.every(request => request.url.startsWith(scope) && request.cache === 'no-store'));
  assert.ok(requests.some(request => request.url === scope && request.redirect === 'error'));
  assert.ok(requests.every(request => request.url !== new URL('./index.html', scope).href));

  goOffline();
  assert.equal(await current.request('./?display=standalone', { mode: 'navigate' }), source['index.html']);
  assert.equal(await current.request('./index.html', { mode: 'navigate' }), source['index.html']);
  assert.equal(await current.request('./app.mjs'), source['app.mjs']);
  assert.equal(await current.request('./hair-stills-header.svg'), source['hair-stills-header.svg']);
  assert.equal(await current.request('./hair-stills-icon.svg'), source['hair-stills-icon.svg']);
  assert.equal(await current.request('./parts/angled%20view.svg'), source['parts/angled view.svg']);
  assert.equal(current.request('./app.mjs?token=fictional'), undefined);
  assert.equal(current.request('./app.mjs', { method: 'POST' }), undefined);
  assert.equal(current.request('./app.mjs', { headers: { Authorization: 'Bearer fictional' } }), undefined);
  assert.equal(current.request('./journal/photo.png'), undefined);
  assert.equal(current.request('https://api.openai.com/v1/responses'), undefined);
  assert.equal(current.request('https://accounts.google.com/gsi/client'), undefined);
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
  assert.deepEqual([...stored.keys()], [currentCache]);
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

  await waiting.lifecycle('activate');
  assert.deepEqual([...stored.keys()], [currentCache, otherCache, waitingCache, laterCache]);
  assert.equal(await waiting.request('./app.mjs'), secondModule);

  const thirdWorker = worker(third.worker, scope);
  await thirdWorker.lifecycle('activate');
  assert.deepEqual([...stored.keys()], [otherCache, waitingCache, laterCache]);

  goOffline();
  const rollback = worker(second.worker, scope);
  await rollback.lifecycle('install');
  await rollback.lifecycle('activate');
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
  const waiting = workerEnvironment().worker(code, scope);
  const tab = { id: 'main', url: scope + '?installed=1', type: 'window' };
  const other = { id: 'other', url: scope + 'index.html', type: 'window' };
  const unrelated = { id: 'side', url: 'https://fixture.invalid/apps/another/', type: 'window' };
  assert.deepEqual(await waiting.activateFrom(tab, [tab, other]), ['other-tabs']);
  assert.deepEqual(await waiting.activateFrom(tab, [other]), ['other-tabs']);
  assert.deepEqual(await waiting.activateFrom(unrelated, [unrelated]), []);
  assert.equal(waiting.activations, 0);
  assert.deepEqual(await waiting.activateFrom(tab, [tab, unrelated]), []);
  assert.equal(waiting.activations, 1);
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
        resolve({ status, headers, body: bytes?.toString() });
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
  assert.equal(page.headers['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');

  const csp = page.headers['Content-Security-Policy'];
  assert.match(csp, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client;/);
  assert.match(csp, /style-src [^;]*'unsafe-inline'/);
  assert.match(csp, /img-src 'self' blob: data:;/);
  assert.match(csp, /media-src 'self' blob:;/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.openai\.com https:\/\/www\.googleapis\.com https:\/\/accounts\.google\.com;/);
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
  assert.equal(privacy.body, await readFile(privacySource, 'utf8'));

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
