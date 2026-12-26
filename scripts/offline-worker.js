const locationScope = new URL(self.registration.scope);
const entry = new URL('index.html', locationScope);
const assets = new URL('assets/', locationScope);
const prefix = 'luodai-offline:' + encodeURIComponent(locationScope.pathname) + ':';
const cacheName = prefix + RELEASE;
const files = new Map(FILES.map(([name, hash]) => [new URL(name, locationScope).href, hash]));

function inScope(href) {
  const url = new URL(href);
  return url.origin === locationScope.origin && url.pathname.startsWith(locationScope.pathname);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const requests = [...files].map(([url, integrity]) => new Request(url, {
      cache: 'reload', mode: 'same-origin', integrity,
    }));
    try {
      await cache.addAll(requests);
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!clients.some(client => inScope(client.url))) {
      const old = (await caches.keys()).filter(name => name.startsWith(prefix) && name !== cacheName);
      await Promise.all(old.map(name => caches.delete(name)));
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'activate-release' && event.source?.url && inScope(event.source.url)) {
    event.waitUntil(self.skipWaiting());
  }
});

async function releaseResponse(request, key, previousAssets) {
  const current = await (await caches.open(cacheName)).match(key);
  if (current) return current;

  // A tab that stayed open can still fetch its original hashed worker and other assets.
  if (previousAssets) {
    for (const name of (await caches.keys()).reverse()) {
      if (!name.startsWith(prefix) || name === cacheName) continue;
      const older = await (await caches.open(name)).match(key);
      if (older) return older;
    }
  }
  return fetch(request);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !inScope(request.url)) return;
  const url = new URL(request.url);
  // SVG symbols share a single cached file regardless of the selected icon.
  url.hash = '';
  if (request.mode === 'navigate' && (url.pathname === locationScope.pathname || url.pathname === entry.pathname)) {
    event.respondWith(releaseResponse(request, entry.href, false));
  } else {
    const asset = url.pathname.startsWith(assets.pathname);
    if (asset || files.has(url.href)) event.respondWith(releaseResponse(request, url.href, asset));
  }
});
