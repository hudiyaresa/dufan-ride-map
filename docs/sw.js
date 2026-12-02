/* Cache the app shell so the map works without signal inside the park.
   Ride photos are shown straight from ancol.com. They are cached only by the gallery's "save photos" button, which
   checks each photo loads first: cross-site responses are opaque, so an error page could not be told apart here.
   Map tiles from tile.openstreetmap.org are NOT cached here (OSM tile policy); the vector map in data.js is enough. */
const VERSI = 'dufan-peta-6';
const FOTO = 'dufan-foto-2';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'data.js', 'vendor/leaflet.js', 'vendor/leaflet.css',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSI).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSI && k !== FOTO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // ride photos: saved copy first, otherwise the network (nothing is stored here)
  if (url.hostname === 'www.ancol.com' && url.pathname.startsWith('/optimize/')) {
    e.respondWith(caches.open(FOTO).then(c => c.match(e.request.url)).then(hit => hit || fetch(e.request)));
    return;
  }
  if (url.origin !== location.origin) return;

  // app files: network first (fresh data when online), cache as fallback
  e.respondWith(
    fetch(e.request)
      .then(r => {
        if (r.ok) { const salin = r.clone(); caches.open(VERSI).then(c => c.put(e.request, salin)); }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
