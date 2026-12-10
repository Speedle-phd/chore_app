# Tutorial: an installable app with push notifications

How Hearth became an app you can install on a phone or computer, and how it sends push
notifications, using Board → Anschnuffeln as the example. It walks through the real code, in the
order it was built, with the reasons behind each choice and the mistakes worth avoiding.

Stack: React + Vite + TypeScript client, Express + MongoDB server, Caddy in front, Docker Compose.
The ideas carry over to other stacks; the file names are Hearth's.

```
Part 1  Installable app (PWA)     manifest, icons, service worker, offline start, updates
Part 2  Smaller downloads         route-level code splitting, precache size
Part 3  Push notifications        keys, subscriptions, sending, showing, tapping
Part 4  A feature on top          Anschnuffeln: pick someone, they get a notification
Part 5  Production                keys on the server, what each person does
Part 6  Testing                   fake sender in tests, real push in a browser
```

---

## Part 1: The installable app

A Progressive Web App (PWA) is a website the browser can install: it gets an icon, opens in its
own window without the address bar, and starts even without a network. Three things make that
happen:

1. a **web app manifest** (name, icons, colours, how it opens),
2. a **service worker** (a script the browser runs in the background, between the page and the
   network),
3. **HTTPS** (`localhost` counts as secure for development).

### 1.1 Plugin and manifest

`vite-plugin-pwa` writes the manifest, injects the list of build files into the service worker,
and registers it. In [frontend/vite.config.ts](../../frontend/vite.config.ts):

```ts
VitePWA({
   strategies: 'injectManifest',   // our own service worker file (needed for push later)
   srcDir: 'src',
   filename: 'sw.ts',
   registerType: 'prompt',         // a new version waits until the person chooses "Reload"
   injectRegister: false,          // we register it ourselves (UpdatePrompt)
   injectManifest: {
      globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
   },
   manifest: {
      name: 'Hearth', short_name: 'Hearth',
      id: '/', start_url: '/', scope: '/',
      display: 'standalone',
      theme_color: '#171F1C', background_color: '#171F1C',
      icons: [
         { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
         { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
         { src: '/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
   },
   devOptions: { enabled: false },
})
```

Why these choices:

- **`injectManifest` instead of `generateSW`:** `generateSW` writes the service worker for you,
  which is fine until you need your own event handlers. Push needs `push` and `notificationclick`
  handlers, so we own the file from the start.
- **`registerType: 'prompt'`:** with `autoUpdate`, a deploy would swap the code under someone
  who is halfway through typing. With `prompt`, the new version waits and the app asks.
- **`maximumFileSizeToCacheInBytes`:** Workbox skips files above the limit (2 MiB by default)
  and only *warns*. An app shell cached without its main script is broken offline. The limit
  is raised on purpose, and Part 2 brings the files far below it anyway.
- **`devOptions.enabled: false`:** a service worker in `vite dev` caches things you're actively
  changing, which is confusing. The consequence: **push can't be tried on the dev server** (see
  Part 6).

Icons live in `frontend/public/`: 192 and 512 px, a **maskable** 512 px (the logo inside the
middle 80 %, so Android can crop it to a circle or a squircle), and a 180 px
`apple-touch-icon` for iOS, which ignores manifest icons. Notifications get one more:
`badge-96x96.png`, the small icon in Android's status bar. Android uses only its transparency
(every visible pixel turns white), so it is the house in white with the flame cut out, on a
transparent background; the normal app icon there shows as a plain white square. In
[index.html](../../frontend/index.html):

```html
<link rel="apple-touch-icon" href="/apple-touch-icon-180x180.png" />
<meta name="theme-color" content="#171F1C" />
<meta name="apple-mobile-web-app-title" content="Hearth" />
```

Don't add `<link rel="manifest">` yourself: the plugin injects it, and two links confuse the
browser.

### 1.2 The service worker

[frontend/src/sw.ts](../../frontend/src/sw.ts) is TypeScript with its own config
([tsconfig.sw.json](../../frontend/tsconfig.sw.json), `lib: ["ES2023", "WebWorker"]`), because a
worker has no DOM. The app's `tsconfig.app.json` excludes it.

```ts
declare const self: ServiceWorkerGlobalScope

// 1. The app shell: every build file, versioned by content hash.
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// 2. Every app page is the single-page app (deep links work offline) ...
registerRoute(
   new NavigationRoute(createHandlerBoundToURL('/index.html'), {
      // ... but never for backend paths: API answers depend on the session and must be live.
      denylist: [/^\/api\//, /^\/uploads\//, /^\/socket\.io\//],
   }),
)

// 3. Uploaded pictures: a new upload gets a new file name, so a cached copy is never outdated.
registerRoute(
   ({ url, request }) => url.origin === self.location.origin && url.pathname.startsWith('/uploads/') && request.destination === 'image',
   new CacheFirst({
      cacheName: 'uploads',
      plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true })],
   }),
)

// 4. A waiting version starts when the page asks (the "Reload" button).
self.addEventListener('message', (event) => {
   if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})
```

The **denylist** matters more than it looks. Without it, the navigation route answers a link to
`/api/ical/<token>.ics` or `/guest/<token>` (served by the backend) with the cached
`index.html`.

### 1.3 Updates: ask, don't surprise

[UpdatePrompt.tsx](../../frontend/src/components/UpdatePrompt.tsx) registers the worker through
the plugin's React hook. When a new version is ready, it shows a toast with a "Reload" action.
An installed app may stay open for days, so it also checks for a new version every hour:

```ts
const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
   onRegisteredSW(_url, registration) {
      if (!registration) return
      setInterval(() => {
         if (navigator.onLine && !registration.installing) void registration.update()
      }, 60 * 60 * 1000)
   },
})
useEffect(() => {
   if (!needRefresh) return
   toast('A new version of Hearth is ready.', {
      id: 'app-update', duration: Infinity,
      action: { label: 'Reload', onClick: () => void updateServiceWorker(true) },
   })
}, [needRefresh, updateServiceWorker])
```

### 1.4 Cache headers decide whether updates arrive

The service worker caches, and so does the HTTP layer. In
[site.caddy](../../frontend/site.caddy):

```
@assets path /assets/*
header @assets Cache-Control "public, max-age=31536000, immutable"

@revalidate not path /assets/* /api/* /uploads/* /socket.io/*
header @revalidate Cache-Control "no-cache"
```

Hashed files in `/assets/` never change, so they can be cached forever. Everything else, above
all `sw.js` and `index.html`, must be revalidated on every load. Otherwise the browser keeps
using an old service worker and updates arrive late or never.

### 1.5 Small things that make it feel like an app

- The installed app's title bar takes `theme-color`. Hearth has seven colour themes, so
  [theme-provider.tsx](../../frontend/src/components/theme-provider.tsx) copies the current
  theme's `--background` into the meta tag whenever the theme changes.
- The page's Content Security Policy (`script-src 'self'`) is unaffected: the service worker is
  a same-origin file.

---

## Part 2: Smaller downloads with route-level code splitting

The whole app was one 1.92 MB JavaScript file. Every first visit paid for every page, and the
file sat close to the precache limit. React Router can load a page's code when it's first
visited ([main.tsx](../../frontend/src/main.tsx)):

```ts
/** A page in its own chunk, fetched on first visit. */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({ Component: (await load()).default })

{ path: 'calendar', lazy: page(() => import('./routes/Calendar.tsx')) },
```

- The route-level `lazy` (instead of `React.lazy`) makes the router fetch the chunk *before* it
  navigates. The current page stays visible until the next one is ready, so no Suspense spinners
  are needed.
- The shell, the guards, home, login and the error pages stay in the main bundle for the first
  paint.
- Result: main bundle **1,925 KB → 782 KB**; the calendar is its own 309 KB chunk.

The service worker still precaches *all* chunks, so the installed app keeps working offline,
and it downloads them in the background after the first paint. Splitting made the first screen
faster; it didn't shrink the total the installed app stores. That's the right trade for an app
people install.

---

## Part 3: Push notifications

### 3.1 How Web Push works

```
          (1) subscribe with the server's PUBLIC key
browser ─────────────────────────────────► push service (Google / Mozilla / Microsoft / Apple)
   │  ◄──────────── endpoint URL + keys ────────┘
   │ (2) POST the subscription
   ▼
server ── stores { endpoint, keys } per account
   │ (3) encrypt the message with the device's keys, sign with the PRIVATE key, POST to the endpoint
   ▼
push service ── delivers when the device is online (TTL: how long it may wait)
   │
   ▼
service worker 'push' event ── showNotification(...)
   │ person taps it
   ▼
'notificationclick' ── open or focus the app at the right page
```

Things that follow from this design:

- **VAPID keys** identify *your server* to the push services. They're generated once. If they
  change, every existing subscription stops working.
- The **endpoint is chosen by the browser**: the server POSTs to a URL it got from a client.
  Accept only the push services' hosts (3.4).
- The message is **end-to-end encrypted**: the push service can't read it. Keep it small anyway:
  a title, a line of text, a URL.
- The browser requires that every push **shows a notification** (`userVisibleOnly: true`). No
  silent pushes.

### 3.2 Server configuration

Three optional variables in [config/env.ts](../../backend/src/config/env.ts): all of them or none.
Docker Compose passes an unset variable as an empty string, so empty means unset:

```ts
const unsetIfEmpty = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional())

VAPID_PUBLIC_KEY: unsetIfEmpty(z.string()),
VAPID_PRIVATE_KEY: unsetIfEmpty(z.string()),
VAPID_SUBJECT: unsetIfEmpty(z.string().regex(/^(mailto:|https:\/\/)/, 'VAPID_SUBJECT must start with mailto: or https://')),
// … .transform(): all three → env.vapid = { publicKey, privateKey, subject }; none → null; some → error
```

Without keys, push is **off and says so**: `GET /api/account/push/key` answers
`{ publicKey: null }`, and sending answers 503 `PUSH_NOT_CONFIGURED`. The UI shows "Push
notifications aren't set up on this server" instead of failing silently.

### 3.3 Storing devices

[pushSubscriptionModel.ts](../../backend/src/models/pushSubscriptionModel.ts): one document per
browser profile, belonging to an **account** (not a household), because one phone receives
notifications for all of a person's households.

```ts
{ userId, endpoint (unique), keys: { p256dh, auth }, userAgent, lastSuccessAt, failures }
```

The endpoint is unique, so a browser that subscribes again updates its entry instead of adding
another. If it subscribes under a different account (a shared computer), the entry moves to
that account: one endpoint, one owner.

### 3.4 Accepting a subscription safely

The browser sends what `PushSubscription.toJSON()` gives. In
[pushRoutes.ts](../../backend/src/push/pushRoutes.ts) the endpoint must be an https URL on a push
service ([domain/push.ts](../../backend/src/domain/push.ts)):

```ts
const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com']

export function isPushEndpoint(endpoint: string): boolean {
   // https only, no user:password, no port, host = one of these or a subdomain of one
}
```

Without this check, anyone signed in could make the server send requests to
`https://mailer:8000/…` or any other internal address (server-side request forgery). Note the
**dot boundary** in the subdomain check: `fcm.googleapis.com.evil.example` must not pass.

### 3.5 Sending and cleaning up

[pushSender.ts](../../backend/src/push/pushSender.ts) wraps the `web-push` library (3.6.7; 4.0 is
ESM-only without types, and this backend is CommonJS):

```ts
await webpush.sendNotification(target, JSON.stringify(message), {
   vapidDetails: vapid,
   TTL: options.ttlSeconds,            // how long the push service may hold it for an offline device
   timeout: 10_000,
   ...(options.topic ? { topic: options.topic } : {}),  // a newer message with this topic replaces a waiting one
})
// 404 / 410 → 'gone' (the subscription no longer exists) · other errors → 'failed'
```

[pushService.ts](../../backend/src/push/pushService.ts) `deliver()` sends to every device of the
given accounts and keeps the list healthy:

- **gone** → delete the device at once,
- **failed** → count it, and delete the device after 5 failures in a row,
- **sent** → reset the count and remember `lastSuccessAt`,
- answer `{ sent, expired, failed }`, so the UI can tell the truth ("Sent to 2 devices").

Logs never contain the endpoint, because it identifies a device; only the push service's host
is logged.

The sender is a dependency of the app (`AppDeps.sendPush`), so tests pass a fake (Part 6).

### 3.6 The browser side

Support differs by platform ([features/push/support.ts](../../frontend/src/features/push/support.ts)):

| Platform | Push works … |
|---|---|
| Chrome, Edge, Firefox (desktop, Android) | in a normal tab |
| Safari on macOS 13+ | in a normal tab |
| **iPhone / iPad (iOS 16.4+)** | **only in the app added to the Home Screen** |
| Vite dev server | not at all (no service worker, see 1.1) |

iPads report a Mac user agent, so "Mac + touch screen" counts as iOS.

Turning it on ([pushApi.ts](../../frontend/src/features/push/pushApi.ts)) happens **only from a
button click**, never on page load. Browsers penalise sites that ask unprompted, and a refusal
is hard to undo.

```ts
const permission = await Notification.requestPermission()
if (permission !== 'granted') throw new PermissionDeniedError('Notifications are blocked …')
const reg = await navigator.serviceWorker.ready
const subscription = (await reg.pushManager.getSubscription())
   ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
await api.post('/account/push/subscriptions', subscription.toJSON())
```

`keyBytes` turns the base64url public key into bytes. The device list marks "This device" by
comparing each saved endpoint with `pushManager.getSubscription()`.

**Signing out** removes this browser's device: it deletes the entry through the API while the
session still exists, then calls `subscription.unsubscribe()`. It's best effort, because signing
out must work even offline. If the API call fails, the push service reports the device as gone
on the next send, and the server deletes it then. **Deleting the account** deletes all its
devices.

### 3.7 Showing the notification and opening the right page

In [sw.ts](../../frontend/src/sw.ts):

```ts
self.addEventListener('push', (event) => {
   const message = event.data?.json() as { title: string; body: string; url: string; tag: string }
   event.waitUntil(
      self.registration.showNotification(message.title, {
         body: message.body,
         icon: '/pwa-192x192.png',
         badge: '/badge-96x96.png',        // Android status bar: white shape on transparent
         tag: message.tag,                 // same tag → the new notification replaces the old one
         data: { url: appPath(message.url) },
      }),
   )
})

self.addEventListener('notificationclick', (event) => {
   event.notification.close()
   const url = appPath(event.notification.data?.url)
   event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
      // navigate() only works for windows this worker controls (not one opened before it installed)
      const moved = open ? await open.navigate(url).then((w) => w?.focus(), () => null) : null
      if (!moved) await self.clients.openWindow(url)
   })())
})
```

`appPath` accepts only paths of this app (`/…`, but not `//…` or `/\…`), so a message can't
send someone to another site.

### 3.8 Settings and live updates

- **Account → Notifications**
  ([NotificationsSection.tsx](../../frontend/src/features/push/NotificationsSection.tsx)): "Turn
  on notifications on this device", the device list with Remove, "Send test notification", and
  one switch per kind. So far the only kind is Anschnuffeln; the reminder and chore kinds follow
  in phase 6.
- When a person turns a device on or off, or mutes a kind, the server sends the live topic
  `'sniff'` to their households, and everyone's member list updates without a reload.

---

## Part 4: Anschnuffeln, a feature on top

The feature was settled in a short question round before any code. Each answer became a rule:

| Decision | Where it lives |
|---|---|
| Every member listed; disabled with the reason ("No account", "Hasn't turned on notifications", "Notifications off") | `sniffStatus()` in [domain/sniff.ts](../../backend/src/domain/sniff.ts) |
| Once per 30 s per sender → recipient | `cooldownLeft()`; enforced on the server (429 + `Retry-After`) and shown as a countdown |
| German text: "Ada hat dich angeschnuffelt 🐼" | `sniffMessage()` |
| Expires after 1 hour; a newer sniff from the same person replaces the older one | `SNIFF_TTL_SECONDS`, Topic + tag `sniff-<memberId>` |
| Household named only when the recipient has several | `sniffMessage({ householdName })` |
| Tapping opens the tab with the sender picked, switching household if needed | URL `/board?tab=sniff&household=<hid>&from=<memberId>` |
| Owners/admins can switch it off for the household | `Household.motivation.sniff` |
| Each person can mute it | `User.notifications.sniff` |

The pure rules have no I/O, so they're unit-tested on their own. The service
([sniffService.ts](../../backend/src/sniff/sniffService.ts)) loads members, devices and settings,
applies the rules, and calls `push.deliver()`. The cooldown lives in memory: there's a single
backend process, and losing it on a restart only allows one early sniff.

The tab ([SniffPanel.tsx](../../frontend/src/features/sniff/SniffPanel.tsx)) uses native radio
buttons inside cards, so the keyboard and screen readers work without extra code. Disabled
people show their reason next to their name.

---

## Part 5: Production

Once on the server ([DEPLOY.md](../../DEPLOY.md), "Push notifications"):

```bash
docker run --rm node:24-alpine npx --yes web-push@3.6.7 generate-vapid-keys
# into .env.production:
VAPID_PUBLIC_KEY=…
VAPID_PRIVATE_KEY=…
VAPID_SUBJECT=mailto:you@example.org     # or https://<your domain>
# restart the backend (or deploy)
```

Each person, once per device: open Hearth over HTTPS → Account → Notifications (or Board →
Anschnuffeln) → **Turn on notifications on this device** → Allow. On iPhone, first Share → **Add
to Home Screen** and open Hearth from there. Then press **Send test notification**.

The backend needs outgoing HTTPS to the push services.

---

## Part 6: Testing

### Automated tests with a fake sender

The real sender is replaced through `createApp(env, { sendPush })`. The fake records what would
have been sent and answers per endpoint, so every path can be tested without a network
([push.int.test.ts](../../backend/src/push/push.int.test.ts)):

```ts
const sent: { endpoint: string; message: PushMessage; options: … }[] = []
const answers = new Map<string, PushResult>()          // endpoint → 'sent' | 'gone' | 'failed'
const sendPush = async (target, message, options) => {
   sent.push({ endpoint: target.endpoint, message, options })
   return answers.get(target.endpoint) ?? 'sent'
}
```

The tests cover:
- push not set up → 503,
- internal addresses refused as endpoints,
- only your own devices listed and removable,
- a device moving between accounts,
- gone and repeatedly failing devices removed,
- account deletion,
- every Anschnuffeln rule: statuses, message, URL, TTL, Topic, cooldown with `Retry-After`,
  sniffing yourself, refusals with reasons, the household name, strangers, the household switch.

The cooldown test fakes only `Date` (`vi.useFakeTimers({ toFake: ['Date'] })`) and moves the
clock with `vi.setSystemTime`.

### Real push in a browser

The dev server has no service worker, so build the production web image and run it next to the
dev backend:

```bash
docker build -t hearth-web-test ./frontend
docker run -d --rm --name hearth-web-test --network chore_app_default -p 127.0.0.1:8090:80 \
  -e DOMAIN=localhost hearth-web-test caddy run --config /etc/caddy/Caddyfile.behind-proxy --adapter caddyfile
```

With Playwright and the installed Edge:

- **A persistent profile:** `chromium.launchPersistentContext(dir, { channel: 'msedge' })`.
  Incognito contexts are never installable.
- **`context.grantPermissions(['notifications'], { origin })`** so the permission prompt doesn't
  block the test.
- **One profile per person:** each gets its own real subscription. With Edge on Windows that's a
  Microsoft WNS endpoint.
- **Read what arrived** with
  `(await navigator.serviceWorker.ready).getNotifications()`: title, body, tag and `data.url`.
- **Instead of tapping:** a script can't tap a real system notification, so open the
  notification's `data.url`, which is what the click handler navigates to.
- **axe:** the app's CSP blocks inline `<script>` tags, so inject axe with
  `page.evaluate(source)` instead of `addScriptTag`.

Clean up afterwards: delete the test accounts (which deletes their devices), stop the container
and remove the image.

---

## Mistakes worth avoiding

- Asking for notification permission on page load. Ask from a button, once the person knows why.
- Accepting any endpoint URL from the client (SSRF). Allow-list the push services.
- Forgetting cache headers: `sw.js` and `index.html` must be `no-cache`, or updates stall.
- A navigation fallback without a denylist, which serves `index.html` for backend links.
- Raising the precache size limit is not enough on its own. Check the build output for "will
  not be precached" warnings.
- Regenerating VAPID keys "just to be safe": every device has to subscribe again.
- Expecting push on the dev server, or in an iPhone Safari tab.
- Treating "sent" as "seen": the push service accepted it, but the operating system may hold
  it (Do Not Disturb, battery savers). Show "Sent to N devices", not "They saw it".
- Leaking the endpoint into logs. It identifies a device.

## What comes next

The plan ([holidays-packing-pwa.md](../plans/holidays-packing-pwa.md)) continues with phase 4
(offline shopping list: a queue of changes made offline, synced later) and phase 6 (push for
chores due, reminders, "assigned to me" and shopping changes, each with its own switch, plus an
e-mail digest switch). Both build on what's described here.
