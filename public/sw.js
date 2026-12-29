const SHELL_CACHE = 'alquran-shell-v7';
const DATA_CACHE = 'alquran-offline-v2';
const SHELL_FILES = [
  './',
  './index.html',
  './privacy.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './alquran-app-icon-512.png',
  './quran-offline.json'
];

async function precacheApplicationShell() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.allSettled(SHELL_FILES.map((file) => cache.add(file)));
  const index = await cache.match('./index.html');
  if (!index) return;
  const html = await index.clone().text();
  const assets = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((path) => path && !path.startsWith('data:') && !path.startsWith('#'))
    .map((path) => new URL(path, self.location.href))
    .filter((url) => url.origin === self.location.origin)
    .map((url) => url.href);
  if (assets.length) await Promise.allSettled([...new Set(assets)].map((url) => cache.add(url)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheApplicationShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('alquran-shell-') && key !== SHELL_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) {
    fetch(request).then((response) => {
      if (response.ok) caches.open(DATA_CACHE).then((cache) => cache.put(request, response.clone()));
    }).catch(() => {});
    return cached;
  }
  const response = await fetch(request);
  if (response.ok) await (await caches.open(DATA_CACHE)).put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) await (await caches.open(DATA_CACHE)).put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok && !url.pathname.endsWith('.mp3')) {
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, response.clone()));
        }
        return response;
      }))
    );
    return;
  }
  if (url.hostname === 'api.alquran.cloud' || url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(cacheFirst(request).catch(() => new Response(JSON.stringify({ code: 503, status: 'OFFLINE', data: null }), { headers: { 'Content-Type': 'application/json' }, status: 503 })));
    return;
  }
  if (url.hostname === 'api.aladhan.com') {
    event.respondWith(networkFirst(request).catch(() => new Response(JSON.stringify({ code: 503, status: 'OFFLINE', data: null }), { headers: { 'Content-Type': 'application/json' }, status: 503 })));
  }
});
