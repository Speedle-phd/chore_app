/// <reference lib="webworker" />
// Service worker (vite-plugin-pwa, injectManifest). Its own file so push notifications can be
// added later (plan: docs/plans/holidays-packing-pwa.md, phases 5–6).
import { ExpirationPlugin } from 'workbox-expiration'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'

declare const self: ServiceWorkerGlobalScope

// The built app shell (JS, CSS, fonts, icons, index.html), versioned by content hash.
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// Every app page is the single-page app. Backend paths never come from the cache: API answers
// depend on the session and must be live, and the guest/iCal links are served by the backend.
registerRoute(
   new NavigationRoute(createHandlerBoundToURL('/index.html'), {
      denylist: [/^\/api\//, /^\/uploads\//, /^\/socket\.io\//],
   }),
)

// Avatars and recipe photos: each upload gets a new random file name, so a cached copy is
// never outdated. Kept small; only successful answers are stored.
registerRoute(
   ({ url, request }) => url.origin === self.location.origin && url.pathname.startsWith('/uploads/') && request.destination === 'image',
   new CacheFirst({
      cacheName: 'uploads',
      plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true })],
   }),
)

// A new version waits until the user chooses "Reload" in the app (UpdatePrompt).
self.addEventListener('message', (event) => {
   if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})
