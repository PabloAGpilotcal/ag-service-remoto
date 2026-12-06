// AG SERVICE REMOTO — service worker
// Subí CACHE_VERSION cada vez que cambies archivos para forzar la actualización.
const CACHE_VERSION = 'ag-service-remoto-v12';

const APP_SHELL = [
  './', './index.html', './manifest.json', './css/style.css',
  './js/app.js', './js/pdfgen.js', './js/membrete.js', './vendor/jspdf.umd.min.js', './vendor/xlsx.full.min.js',
  './img/icon-192.png', './img/icon-512.png', './img/icon-192-maskable.png', './img/icon-512-maskable.png',
  './img/apple-touch-icon.png', './img/favicon.png', './img/portada.jpg', './img/portada-foto.jpg',
  './img/fondo-lote.jpg', './img/fondo-cosechadora.jpg', './img/fondo-tractor.jpg', './img/fondo-pulverizadora.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// La IA (api.anthropic.com) nunca pasa por la caché.
// Network-first para HTML/CSS/JS; cache-first para imágenes.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  // Los archivos con ?v= se piden siempre a la red primero (ver index.html)
  if (/\.(png|jpg|jpeg|svg|webp)$/i.test(req.url)) {
    event.respondWith(caches.match(req).then((c) => c || fetch(req).then((r) => { const cl = r.clone(); caches.open(CACHE_VERSION).then((ca) => ca.put(req, cl)); return r; })));
    return;
  }
  event.respondWith(fetch(req, { cache: 'no-cache' }).then((r) => { const cl = r.clone(); caches.open(CACHE_VERSION).then((ca) => ca.put(req, cl)); return r; }).catch(() => caches.match(req)));
});
