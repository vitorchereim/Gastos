// Service worker: guarda os arquivos do app para funcionar offline.
// Ao publicar uma nova versão, aumente o número abaixo para forçar a atualização do cache.
const CACHE = 'gastos-v5';
const ARQUIVOS = [
  './', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.json',
  'js/util.js', 'js/parser.js', 'js/cripto.js', 'js/banco.js', 'js/modelo.js', 'js/nuvem.js',
  'vendor/msal-browser.min.js', 'vendor/chart.umd.min.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Só arquivos do próprio app passam pelo cache. Login Microsoft e OneDrive vão direto para a rede.
// Estratégia: responde do cache na hora e atualiza em segundo plano (a versão nova aparece na abertura seguinte).
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const chave = req.mode === 'navigate' ? 'index.html' : req;
    const guardado = await cache.match(chave, { ignoreSearch: true });
    const rede = fetch(req).then(res => {
      if (res.ok) cache.put(chave, res.clone());
      return res;
    }).catch(() => null);
    if (guardado) { e.waitUntil(rede); return guardado; }
    return (await rede) || new Response('Sem conexão', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  })());
});
