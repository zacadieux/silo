// Service worker: makes Silo installable and keeps the app shell available when the server is briefly unreachable.
// Media and API calls always go to the network.
const CACHE = 'silo-shell-v15';
const SHELL = ['/', '/index.html', '/style.css', '/app.js', '/util.js', '/season.js', '/video.js', '/music.js', '/playlists.js', '/profiles.js', '/admin.js', '/youtube.js', '/artwork.js', '/fonts/archivo-latin.woff2', '/logo.svg', '/icon.svg', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network first so updates show up right away; fall back to the cached shell offline.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && SHELL.includes(url.pathname)) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))),
  );
});
