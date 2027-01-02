/* Lumina3D Studio Unified Service Worker (App Shell Cache + Seamless Update) */
const CACHE_NAME = 'lumina-studio-v11';
const PRECACHE = [
  './manifest.webmanifest',
  './shared/typography.css',
  './shared/header.css',
  './shared/mobile-shell.css',
  './shared/mobile-shell.js',
  './shared/native-bridge.js',
  './shared/install-app.css',
  './shared/install-app.js',
  './shared/i18n.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-192-maskable.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Cache-first with background refresh for static assets/samples/icons
  if (
    url.pathname.includes('/samples/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.includes('/shared/')
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const net = fetch(req).then((r) => {
          if (r && r.status === 200) cache.put(req, r.clone());
          return r;
        }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // Network-first for HTML/JS/CSS app pages with offline cache fallback
  event.respondWith(
    fetch(req).then((r) => {
      if (r && r.status === 200) {
        const copy = r.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
      }
      return r;
    }).catch(() => caches.match(req))
  );
});
