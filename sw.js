// Offline support: serve from the network when possible, fall back to cache.
// Bump VERSION when you change app files so phones pick up the update.
const VERSION = 'budget-v28';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/budget.js',
  './js/config.js',
  './js/dates.js',
  './js/store.js',
  './js/sync.js',
  './js/trend.js',
  './js/util.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './vendor/supabase.js',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never
  // stores the previous version's files
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    // 'no-cache': always ask the server (cheap: it answers "not modified"
    // when nothing changed), so updates show up right away
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))),
  );
});
