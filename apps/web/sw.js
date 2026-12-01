// FERSUAZ: app instalable. La red manda siempre (los datos cambian a diario); la copia guardada solo
// sirve para abrir la app sin señal. Las llamadas a la API (otro dominio) nunca se guardan.
const VERSION = '__VERSION__';
const CACHE = `fersuaz-${VERSION}`;
const BASE = ['./offline.html', './manifest.webmanifest', './assets/brand/fersuaz-logo-color.svg', './assets/app/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('fersuaz-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/version.txt')) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(req);
      if (r.ok && r.type === 'basic') { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(req, copia)).catch(() => {}); }
      return r;
    } catch {
      // Sin señal: el panel necesita el servidor, así que se muestra la página de "sin conexión".
      if (req.mode === 'navigate') return (await caches.match('./offline.html')) ?? Response.error();
      return (await caches.match(req)) ?? Response.error();
    }
  })());
});
