/* SAUNA ATLAS service worker.
 * - App shell (navigation) : network first, cached index.html as offline fallback.
 * - Built assets (/assets/*, hashed) : cache first.
 * - Never caches API traffic (Supabase, /api/address/*, map tiles) — personal data stays network-only.
 */
const VERSION = 'v4'; // v4: 없는 파일 대신 받은 HTML을 /assets/ 캐시에 넣지 않음(이전 캐시 정리)
const SHELL = `sauna-atlas-shell-${VERSION}`;
const ASSETS = `sauna-atlas-assets-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/index.html', '/manifest.webmanifest', '/icons/hot-spring.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sauna-atlas-') && k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase / map tiles / fonts: browser default
  if (url.pathname.startsWith('/api/')) return; // server functions: never cached here

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put('/index.html', copy));
          return res;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            // 없는 파일 요청에는 사이트가 index.html(200)을 돌려줄 수 있으므로 HTML은 캐시하지 않습니다.
            if (res.ok && !(res.headers.get('content-type') ?? '').includes('text/html')) {
              const copy = res.clone();
              caches.open(ASSETS).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
