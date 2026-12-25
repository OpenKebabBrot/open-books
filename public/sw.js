// Offline nur ansehen: App, zuletzt geladene Bücher und Cover. Änderungen brauchen Internet.
const SHELL = 'shell';
const DATA = 'data';

const STATIC = ['/theme.js', '/manifest.webmanifest', '/icon-180.png'];

async function saveShell(response) {
  if (!response.ok) throw new Error(`Status ${response.status}`);
  const cache = await caches.open(SHELL);
  const html = await response.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  let isNew = false;
  for (const url of assets)
    if (!(await cache.match(url))) {
      await cache.add(url);
      isNew = true;
    }
  if (isNew) await cache.addAll(STATIC);
  await cache.put('/', response);
  if (!isNew) return;
  // Alte Versionen wegräumen, aber erst wenn die neue vollständig da ist.
  for (const req of await cache.keys()) {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/assets/') && !assets.includes(pathname)) await cache.delete(req);
  }
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(fetch('/', { cache: 'no-cache' }).then(saveShell));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function online(request) {
  const res = await fetch(request, { signal: AbortSignal.timeout(6000) });
  if (res.status >= 500) throw new Error(`Status ${res.status}`); // Server weg: wie offline
  return res;
}

async function page(event) {
  try {
    const res = await online(event.request);
    if (res.ok) event.waitUntil(saveShell(res.clone()).catch(() => {}));
    return res;
  } catch (e) {
    const saved = await caches.match('/', { cacheName: SHELL });
    if (saved) return saved;
    throw e;
  }
}

async function state(event) {
  try {
    const res = await online(event.request);
    if (res.ok) await (await caches.open(DATA)).put('/api/state', res.clone());
    if (res.status === 401) await caches.delete(DATA);
    return res;
  } catch (e) {
    const saved = await caches.match('/api/state', { cacheName: DATA });
    if (!saved) throw e;
    return new Response(saved.body, { headers: { 'content-type': 'application/json', 'x-offline': '1' } });
  }
}

async function first(event, name) {
  const saved = await caches.match(event.request, { cacheName: name });
  if (saved) return saved;
  const res = await fetch(event.request);
  if (res.ok) await (await caches.open(name)).put(event.request, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const { pathname, origin } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin) return;
  if (e.request.mode === 'navigate' && pathname === '/') e.respondWith(page(e));
  else if (pathname === '/api/state') e.respondWith(state(e));
  else if (pathname.startsWith('/api/cover/')) e.respondWith(first(e, DATA));
  else if (pathname.startsWith('/assets/') || STATIC.includes(pathname)) e.respondWith(first(e, SHELL));
});
