/*
 * sw.js — Service worker de TicketeoMex.
 *
 * Dos estrategias de caché:
 *   1) CACHE FIRST (primero caché)  → archivos de la app: HTML, CSS, JS, íconos, manifest.
 *      Se sirven al instante desde la caché; si no están, se piden a la red y se guardan.
 *   2) NETWORK FIRST (primero red)  → datos JSON (/data/catalogo.json: catálogo de productos).
 *
 * Extra: el motor del lector de tickets (Tesseract.js desde cdn.jsdelivr.net) y la tipografía
 * (Google Fonts) se guardan con Cache First en su propia caché, para funcionar sin internet
 * después de la primera vez.
 *
 * Las peticiones a /api/ (cuentas y gastos de cada usuario) NO se guardan en caché,
 * para que los datos de una cuenta nunca se muestren a otra persona.
 *      Se intenta traer lo más reciente; si no hay internet, se responde con la última copia guardada.
 *
 * Además: Background Sync ("sync-gastos") para subir gastos y presupuestos pendientes al volver la conexión.
 *
 * Cambia VERSION cada vez que modifiques archivos de la app para que se actualice la caché.
 */
const VERSION = 'v3.0.0';
const CACHE_ESTATICO = `ticketeo-estatico-${VERSION}`;
const CACHE_DATOS = `ticketeo-datos-${VERSION}`;
const CACHE_OCR = 'despensa-ocr-v1';      // motor del lector de tickets (no cambia con cada versión; se conserva)
const CACHE_FUENTES = 'ticketeo-fuentes-v1'; // tipografía Plus Jakarta Sans

const APP_SHELL = [
  '/',
  '/index.html',
  '/offline.html',
  '/admin.html',
  '/manifest.json',
  '/css/styles.css',
  '/js/db.js',
  '/js/sync.js',
  '/js/camara.js',
  '/js/catalogo.js',
  '/js/ticket.js',
  '/js/reporte.js',
  '/js/auth.js',
  '/js/soporte.js',
  '/js/app.js',
  '/js/admin.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png'
];

const DATOS_INICIALES = ['/data/catalogo.json'];   // catálogo de productos (JSON)

// Funciones compartidas con la página (IndexedDB + sincronización)
importScripts('/js/db.js', '/js/sync.js');

/* ---------- Instalación: precarga ---------- */
self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_ESTATICO).then((c) => c.addAll(APP_SHELL)),
      caches.open(CACHE_DATOS).then((c) => c.addAll(DATOS_INICIALES))
    ]).then(() => self.skipWaiting())
  );
});

/* ---------- Activación: limpia cachés viejas ---------- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(
        claves
          .filter((k) => /^(despensa|ticketeo)-/.test(k) && ![CACHE_ESTATICO, CACHE_DATOS, CACHE_OCR, CACHE_FUENTES].includes(k))
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/* ---------- Estrategia 1: Cache First ---------- */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE_ESTATICO);
  const enCache = await cache.match(request, { ignoreSearch: true });
  if (enCache) return enCache;

  const respuesta = await fetch(request);
  if (respuesta.ok && respuesta.type === 'basic') {
    cache.put(request, respuesta.clone());
  }
  return respuesta;
}

/* ---------- Estrategia 2: Network First ---------- */
async function networkFirst(request) {
  const cache = await caches.open(CACHE_DATOS);
  try {
    const respuesta = await fetch(request);
    if (respuesta.ok) cache.put(request, respuesta.clone());
    return respuesta;
  } catch (error) {
    const enCache = await cache.match(request, { ignoreSearch: true });
    if (enCache) {
      // Marca la respuesta para que la app sepa que viene de la caché.
      const headers = new Headers(enCache.headers);
      headers.set('X-Desde-Cache', '1');
      return new Response(enCache.body, { status: enCache.status, statusText: enCache.statusText, headers });
    }
    return new Response(JSON.stringify({ error: 'offline', gastos: [] }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}

/* ---------- Enrutador de peticiones ---------- */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;           // los POST de sincronización van directo a la red

  const url = new URL(request.url);

  // Motor y datos del lector de tickets (otro dominio): Cache First
  if (/^(cdn\.jsdelivr\.net|tessdata\.projectnaptha\.com)$/.test(url.hostname)) {
    event.respondWith(
      caches.open(CACHE_OCR).then(async (cache) => {
        const enCache = await cache.match(request);
        if (enCache) return enCache;
        const respuesta = await fetch(request);
        if (respuesta.ok || respuesta.type === 'opaque') cache.put(request, respuesta.clone());
        return respuesta;
      })
    );
    return;
  }

  // Tipografía (Google Fonts): Cache First en su propia caché
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    event.respondWith(
      caches.open(CACHE_FUENTES).then(async (cache) => {
        const enCache = await cache.match(request);
        if (enCache) return enCache;
        try {
          const respuesta = await fetch(request);
          if (respuesta.ok || respuesta.type === 'opaque') cache.put(request, respuesta.clone());
          return respuesta;
        } catch (e) {
          return new Response('', { status: 504 }); // sin internet: se usa la fuente del sistema
        }
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Datos privados de cada cuenta: siempre directo a la red, nunca a la caché.
  if (url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/data/')) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      // Página no guardada y sin internet → página offline
      cacheFirst(request).catch(() => caches.match('/offline.html'))
    );
    return;
  }

  event.respondWith(cacheFirst(request));
});

/* ---------- Background Sync ---------- */
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-gastos') {
    event.waitUntil(
      (async () => {
        const sesion = await self.DespensaDB.leerSesion();
        if (!sesion) return null;                    // nadie ha iniciado sesión
        self.DespensaDB.usar(sesion.usuario.id);
        return self.DespensaSync.sincronizar();
      })().then(async (resultado) => {
        if (!resultado) return;
        const clientes = await self.clients.matchAll({ includeUncontrolled: true });
        clientes.forEach((c) => c.postMessage({ tipo: 'sync-completo', resultado }));
      })
      // Si falla, la promesa se rechaza y el navegador reintenta más tarde.
    );
  }
});
