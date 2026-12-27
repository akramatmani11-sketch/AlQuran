const SHELL_CACHE = 'alquran-shell-v4';
const DATA_CACHE = 'alquran-offline-v1';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './icon.svg', './quran-offline.json', './adhan_omar_hisham.mp3'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('alquran-shell-') && key !== SHELL_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) {
    fetch(request).then(response => {
      if (response.ok) caches.open(DATA_CACHE).then(cache => cache.put(request, response.clone()));
    }).catch(() => {});
    return cached;
  }
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(DATA_CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(DATA_CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(response => {
        if (response.ok) caches.open(SHELL_CACHE).then(cache => cache.put(request, response.clone()));
        return response;
      }))
    );
    return;
  }

  if (url.hostname === 'api.alquran.cloud') {
    event.respondWith(cacheFirst(request).catch(() => new Response(JSON.stringify({ code: 503, status: 'OFFLINE', data: null }), { headers: { 'Content-Type': 'application/json' }, status: 503 })));
    return;
  }

  if (url.hostname === 'api.aladhan.com') {
    event.respondWith(networkFirst(request).catch(() => new Response(JSON.stringify({ code: 503, status: 'OFFLINE', data: null }), { headers: { 'Content-Type': 'application/json' }, status: 503 })));
  }
});