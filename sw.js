// Service worker: permite abrir la app sin internet.
// Cambia VERSION cada vez que subas cambios para forzar la actualización.
const VERSION = 'caducidades-v1';
const APP = [
  './', './index.html', './css/styles.css', './manifest.webmanifest', './firebase-config.js',
  './js/app.js', './js/logic.js', './js/parser.js', './js/db.js', './js/pdfreader.js',
  './icons/icon-192.png', './icons/icon-512.png',
];
const CDN = ['cdn.jsdelivr.net', 'www.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(APP)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Archivos de la app: primero red (para tener la última versión), si no hay, caché.
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copia = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copia));
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))),
    );
    return;
  }

  // Librerías (pdf.js y Firebase) con versión fija: primero caché.
  if (CDN.includes(url.hostname)) {
    e.respondWith(
      caches.match(req).then((r) => r || fetch(req).then((res) => {
        const copia = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copia));
        return res;
      })),
    );
  }
});
