const CACHE = 'streamtts-v1';
const ASSETS = [
  '/index.html',
  '/manifest.json',
  '/styles.css',
  '/app.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then(cached => {
      const fetched = fetch(event.request).then(res => {
        if (res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, clone));
        }
        return res;
      }).catch(() => cached);
      return fetched || cached;
    })
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'KEEPALIVE') {
    self.clients.matchAll().then(clients => {
      clients.forEach(client => client.postMessage({ type: 'KEEPALIVE_ACK' }));
    });
  }
});
