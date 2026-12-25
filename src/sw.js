const version = BUILD_VERSION;
const assets = BUILD_ASSETS;
const scope = self.registration.scope;
const prefix = `hair-stills-shell:${encodeURIComponent(scope)}:`;
const cacheName = prefix + version;
const indexURL = new URL('./index.html', scope).href;
const integrityByURL = new Map(assets.map(([path, integrity]) => [
  new URL(path, scope).href,
  integrity,
]));

function shellRequest(url, integrity) {
  return new Request(url, { integrity, cache: 'no-store', redirect: 'error' });
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      // An identical rollback can reuse its complete, previously verified shell.
      const entries = [...integrityByURL];
      if ((await Promise.all(entries.map(([url]) => cache.match(url)))).every(Boolean)) return;
      // A partial or mixed-version deployment must leave the previous worker in place.
      await cache.addAll(entries.map(([url, integrity]) => shellRequest(url, integrity)));
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // CacheStorage lists names in creation order. A concurrent install can already
    // have opened a newer cache while this worker is activating.
    const names = await caches.keys();
    const current = names.indexOf(cacheName);
    const previous = current < 0 ? [] : names.slice(0, current).filter(name => name.startsWith(prefix));
    // Keep one verified predecessor available for a rollback.
    await Promise.all(previous.slice(0, -1).map(name => caches.delete(name)));
  })());
});

self.addEventListener('message', event => {
  const source = event.source;
  const reply = event.ports[0];
  if (event.data?.type !== 'hair-stills-activate' || !reply ||
      source?.type !== 'window' || !source.url.startsWith(scope)) return;

  event.waitUntil((async () => {
    try {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const inScope = windows.filter(client => client.url.startsWith(scope));
      if (inScope.length !== 1 || inScope[0].id !== source.id) {
        reply.postMessage('other-tabs');
        return;
      }
      await self.skipWaiting();
    } catch {
      reply.postMessage('unavailable');
    }
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('authorization') || request.headers.has('range')) return;

  let url = request.url;
  if (request.mode === 'navigate') {
    const page = new URL(url);
    page.search = '';
    if (page.href === scope || page.href === indexURL) url = scope;
  }

  const integrity = integrityByURL.get(url);
  if (integrity === undefined) return;

  event.respondWith((async () => {
    const cached = await caches.match(url, { cacheName });
    return cached ?? fetch(shellRequest(url, integrity));
  })());
});
