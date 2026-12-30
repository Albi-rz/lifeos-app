// Guarda la app para que abra sin internet. Los datos NO pasan por aqui.
const CACHE = 'lifeos-v15';
const FILES = ['./', './index.html', './app.css', './js/app.js', './js/store.js', './js/model.js', './js/parser.js', './js/sheet.js', './js/excel.js', './manifest.json', './logo.svg', './logo-192.png', './logo-512.png', './logo-apple-180.png'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  const lib = /^(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !lib)) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
