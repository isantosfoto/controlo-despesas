/* Offline: guarda a app na primeira abertura (quando servida por http/https).
   Aberta como ficheiro local, já funciona sem rede.
   Rede primeiro, cache como reserva: assim uma versão nova publicada
   entra logo na abertura seguinte, sem ficar presa em cache antiga. */
const CACHE = 'controlo-despesas-v22';
const FICHEIROS = ['index.html','styles.css','app.js','core.js','xlsx-import.js',
  'manifest.webmanifest','icons/favicon.svg',
  'icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FICHEIROS.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(chaves => Promise.all(chaves.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(resposta => {
      if (resposta && resposta.ok && new URL(e.request.url).origin === self.location.origin) {
        const copia = resposta.clone();
        caches.open(CACHE).then(c => c.put(e.request, copia));
      }
      return resposta;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })
      .then(r => r || caches.match('index.html')))
  );
});
