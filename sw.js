// OncoWarmth service worker. Scoped cache names use the "oncowarmth-" namespace;
// active cache is "oncowarmth-v19.4-shell" and older "oncowarmth-*" caches are pruned on activate.
// The app shell is precached so the entire experience works offline after first load.
//
// v18 upgrade path (v17, P1 audit fixes): fetches are NETWORK-FIRST with a
// cache fallback, so a returning user picking up the new worker revalidates
// every shell file against the network instead of being served the stale
// cache-first shell forever. Offline reloads still resolve from the
// versioned "oncowarmth-v19.4-shell" cache, and successful network responses
// refresh the cache in the background.

const CACHE_SCOPE = 'oncowarmth-';
const CACHE_NAME = 'oncowarmth-v19.4-shell';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/app.js',
  './src/caregiver-view.js',
  './src/charts.js',
  './src/storage.js',
  './src/trajectory-view.js',
  './src/engine/prng.js',
  './src/engine/thermal-risk.js',
  './src/engine/temperature.js',
  './src/engine/neutropenia.js',
  './src/engine/ml-triage.js',
  './src/engine/presets.js',
  './src/engine/export.js',
  './src/engine/handoff.js',
  './src/engine/share-link.js',
  './src/engine/seven-day-strip.js',
  './src/engine/readiness-checklist.js',
  './src/engine/cycle-timeline.js',
  './src/engine/trend-sparkline.js',
  './src/engine/visit-export.js',
  './src/engine/quick-reference.js',
  './src/engine/trajectory-drill.js'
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
            .filter((key) => key.startsWith(CACHE_SCOPE) && key !== CACHE_NAME)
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
    caches.open(CACHE_NAME).then((cache) =>
      // Network first: try the network so upgraded shell files are picked up
      // immediately, then fall back to the versioned cache when offline.
      fetch(event.request)
        .then((response) => {
          if (response && response.ok) {
            cache.put(event.request, response.clone());
          }
          return response;
        })
        .catch(() =>
          cache.match(event.request, { ignoreSearch: true }).then((cached) => {
            if (cached) {
              return cached;
            }
            // Only navigations fall back to the app shell; a failed subresource
            // request must not receive HTML with the wrong MIME type.
            if (event.request.mode === 'navigate') {
              return cache.match('./index.html');
            }
            return Response.error();
          })
        )
    )
  );
});
