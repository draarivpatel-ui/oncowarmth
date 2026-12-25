// OncoWarmth service worker. Scoped cache names use the "oncowarmth-v1" prefix only.
// The app shell is precached so the entire experience works offline after first load.

const CACHE_PREFIX = 'oncowarmth-v1';
const CACHE_NAME = CACHE_PREFIX + '-shell';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/app.js',
  './src/charts.js',
  './src/storage.js',
  './src/engine/prng.js',
  './src/engine/thermal-risk.js',
  './src/engine/neutropenia.js',
  './src/engine/ml-triage.js',
  './src/engine/presets.js',
  './src/engine/export.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return response;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
