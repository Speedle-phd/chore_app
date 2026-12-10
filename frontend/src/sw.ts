/// <reference lib="webworker" />
// Service worker (vite-plugin-pwa, injectManifest): app shell cache and push notifications
// (plan: docs/plans/holidays-packing-pwa.md, phases 5–6).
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

/** What the server sends (backend/src/push/pushSender.ts `PushMessage`). */
type PushMessage = { title: string; body: string; url: string; tag: string }

/** Only paths of this app; anything else opens the start page. */
const appPath = (url: unknown) => (typeof url === 'string' && url.startsWith('/') && !/^\/[/\\]/.test(url) ? url : '/')

// Every push shows a notification (browsers require it). The tag makes a newer notification
// from the same source (e.g. the same person sniffing again) replace the older one.
self.addEventListener('push', (event) => {
   let message: PushMessage
   try {
      message = event.data?.json() as PushMessage
   } catch {
      message = { title: 'Hearth', body: event.data?.text() ?? '', url: '/', tag: 'hearth' }
   }
   event.waitUntil(
      self.registration.showNotification(message.title, {
         body: message.body,
         icon: '/pwa-192x192.png',
         // Android's status bar icon: only the alpha channel counts, so an opaque icon is a white square.
         badge: '/badge-96x96.png',
         tag: message.tag,
         data: { url: appPath(message.url) },
      }),
   )
})

// Tapping it opens the page it's about: in an open Hearth window if there is one.
self.addEventListener('notificationclick', (event) => {
   event.notification.close()
   const url = appPath((event.notification.data as { url?: unknown } | null)?.url)
   event.waitUntil(
      (async () => {
         const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
         const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
         // navigate() only works for windows this worker controls (not one opened before it installed).
         const moved = open ? await open.navigate(url).then((w) => w?.focus(), () => null) : null
         if (!moved) await self.clients.openWindow(url)
      })(),
   )
})
