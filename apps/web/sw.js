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
// Android: fotos compartidas desde WhatsApp (menú Compartir → FERSUAZ). Se guardan en el teléfono y el panel
// las sube a la Bandeja de WhatsApp con la sesión de la persona (aquí no se usa ninguna credencial).
async function recibirCompartidas(req) {
  try {
    const fd = await req.formData();
    const fotos = fd.getAll('fotos').filter((f) => f && typeof f === 'object' && f.size);
    if (fotos.length) {
      const db = await new Promise((ok, ko) => { const r = indexedDB.open('fz-compartir', 1); r.onupgradeneeded = () => r.result.createObjectStore('fotos', { keyPath: 'id', autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
      await new Promise((ok, ko) => { const tx = db.transaction('fotos', 'readwrite'); const st = tx.objectStore('fotos'); for (const f of fotos) st.add({ blob: f, nombre: f.name, tipo: f.type }); tx.oncomplete = ok; tx.onerror = () => ko(tx.error); });
    }
  } catch { /* si falla, la bandeja se abre igual y se pueden agregar desde la galería */ }
  return Response.redirect('./panel.html#bandeja?sec=fotos', 303);
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/compartir')) { e.respondWith(recibirCompartidas(req)); return; }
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
