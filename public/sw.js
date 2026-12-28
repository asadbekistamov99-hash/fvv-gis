// Keeps the application's own files so that it opens without a network.
// Data (/api) and the map are not handled here: the application stores those itself.
const CACHE = 'fvv-app-v1';
const PAGE = '/index.html';

async function storePage(response) {
  const cache = await caches.open(CACHE);
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]);
  await Promise.all(
    files.map(async (file) => {
      if (!(await cache.match(file))) await cache.add(file);
    })
  );
  await cache.put(PAGE, response);
  // Files of earlier builds are no longer named by the page.
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/assets/index-') && !files.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetch(PAGE, { cache: 'no-cache' }).then(storePage).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || /^\/(api|tiles)\//.test(url.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.headers.get('Content-Type')?.includes('text/html')) {
            event.waitUntil(storePage(response.clone()).catch(() => undefined));
          }
          return response;
        })
        .catch(async () => (await caches.match(PAGE)) ?? Response.error())
    );
    return;
  }
  event.respondWith(
    caches.match(request).then(
      (copy) =>
        copy ??
        fetch(request).then(async (response) => {
          if (response.ok && /^\/(assets|fonts|images)\//.test(url.pathname)) {
            const kept = response.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, kept)));
          }
          return response;
        })
    )
  );
});
