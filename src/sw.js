const version = BUILD_VERSION;
const assets = BUILD_ASSETS;
const scope = self.registration.scope;
const prefix = `hairmoir-shell:${encodeURIComponent(scope)}:`;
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
      // A partial or mixed-version deployment must leave the previous worker in place.
      await cache.addAll([...integrityByURL].map(([url, integrity]) => shellRequest(url, integrity)));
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
    const previous = current < 0 ? [] : names.slice(0, current);
    await Promise.all(previous.filter(name => name.startsWith(prefix)).map(name => caches.delete(name)));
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
