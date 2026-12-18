/* Offline: guarda a app na primeira abertura (quando servida por http/https).
   Aberta como ficheiro local, já funciona sem rede. */
const CACHE = 'controlo-despesas-v18';
const FICHEIROS = ['index.html','styles.css','app.js','core.js','xlsx-import.js',
  'manifest.webmanifest','icons/favicon.svg',
  'icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHEIROS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(chaves =>
    Promise.all(chaves.filter(k => k !== CACHE).map(k => caches.delete(k)))));
});
self.addEventListener('fetch', e => {
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
