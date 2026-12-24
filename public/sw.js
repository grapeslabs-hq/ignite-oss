// Ignite service worker: makes the app installable and usable offline.
// - Hashed build assets, icons and fonts: cache-first (their URLs change when their content does).
// - Page loads: network-first, falling back to the cached app shell when offline (only a 200 answer is kept as the shell).
// - /api/*: never cached (plans are private and always come from the server or the app's own local copy).
const SHELL = 'ignite-shell-v2'
const ASSETS = 'ignite-assets-v1'
const MAX_ASSETS = 80

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png', '/theme.js'])))
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

async function trim(cache) {
  const keys = await cache.keys()
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(k)
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // An adviser link's page, an invite's, the account pages, /email/stop and /guide are never kept: they must not become the
  // offline copy of the app.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || ['/r', '/join', '/verify', '/reset', '/forgot', '/account', '/email/stop', '/guide'].includes(url.pathname) || url.pathname.startsWith('/oauth/')) return

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // Only the app itself becomes the offline shell, never an error page (an unknown address is a 404 page).
          if (res.ok) {
            const copy = res.clone()
            caches.open(SHELL).then((c) => c.put('/', copy))
          }
          return res
        })
        .catch(() => caches.match('/', { cacheName: SHELL })),
    )
    return
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(ASSETS).then((c) => c.put(req, copy).then(() => trim(c)))
        }
        return res
      })),
    )
  }
})
