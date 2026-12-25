# Plan: Public holidays, packing lists, installable app (offline shopping, push)

Status: **phases 1–3, 5 and 6 done and committed** (1–2 on 2026-11-16, 3 on 2026-12-06, 5–6 by 2026-12-13, with the push follow-ups below); **phase 4 (offline shopping list) is open**. Features 1, 3 and 11 from [household-extras.md](household-extras.md). Conventions: [../HANDOFF.md](../HANDOFF.md).

## User decisions (2026-11-16)

- **Holidays:** Germany only; **public holidays only (no school holidays)**; **one Bundesland per household**; **display only** (chores are not moved or skipped).
- **Packing lists:** **own page**, plus a link from vacation entries.
- **Installable app:** offline for the **shopping list only**; push for **chores due/overdue, reminders, "assigned to me", shopping changes** (each person can turn each kind off).

## App choices (not user decisions; the user can overrule)

- **Regional holidays** that apply only in parts of a state (Fronleichnam in parts of Saxony and Thuringia, Mariä Himmelfahrt in parts of Bavaria) are shown, labelled "only in parts of <state>". **Augsburger Friedensfest** (city of Augsburg only) is left out.
- Holidays are computed on the server (pure domain function) and fetched by the calendar per visible range; they are **not** calendar items, so they don't touch stats, chores, the iCal feed or the digest.
- No region set = no holidays shown (default for existing households).
- Push "chores due" and "reminders" go out once a day at **08:00 local**, together with the e-mail digest (same worker run, own claim).
- Account → Notifications gets an **e-mail digest on/off** switch too (HANDOFF open item 2), since push and e-mail settings belong on the same screen.
- Push is **off when VAPID keys aren't configured**: the settings show "push isn't set up on this server" (no silent fallback).
- Offline sync conflicts: last write wins per field; a queued change to an item someone else deleted is dropped with a visible notice ("1 change couldn't be applied: …").

---

## Phase 1 — Public holidays (S) ✅ done 2026-11-16

**Domain (`backend/src/domain/holidays.ts`, use the `domain-rules` skill):**
- `STATES`: the 16 Bundesländer (`BW, BY, BE, BB, HB, HH, HE, MV, NI, NW, RP, SL, SN, ST, SH, TH`) with names.
- Cited data table: each holiday with `id`, German name, rule (fixed date / offset from Easter Sunday / "Wednesday before 23 Nov" for Buß- und Bettag), states, `partialIn` (states where it applies only in some municipalities), `since`/`until` years (e.g. Weltfrauentag BE since 2019, MV since 2023; Weltkindertag TH since 2019) and one-off years (e.g. Reformationstag 2017 nationwide, 8 May 2020 and 2025 in Berlin). Sources: the states' holiday laws (Feiertagsgesetze); verify every entry, cite them in the table.
- `easterSunday(year)` (anonymous Gregorian algorithm), `holidays(state, fromDate, toDate)` → `[{ date, name, partial }]`.
- Tests: Easter for known years; full lists for a few states and years against the official lists; the year boundaries of `since`/`until`; one-off holidays.

**Server:**
- `Household.region: { state: StateCode | null }` (default null). `PATCH /api/households/:hid/region` (managers, `canManage`), view field `region`, live `'household'` topic.
- `GET /api/households/:hid/holidays?from=YYYY-MM-DD&to=YYYY-MM-DD` (members; range capped, e.g. 400 days) → `{ state, holidays: [...] }`; empty when no region.
- Integration tests: permission (403 non-managers, 404 strangers), validation, range cap.

**Client:**
- Settings → Household: "Region (public holidays)" select (managers; others see it read-only).
- Calendar: `useHolidays(range)`; holidays shown as read-only grey all-day entries with a flag icon (month, week, day, list and year views), listed first in the day. **Built differently:** no day-cell tint (the calendar wrapper owns `dayCellClass`; overriding it would drop the cell borders) and no popover — the entry text says "· only in parts of Bayern" and has a tooltip with the full text; clicking does nothing. Filter: "Public holidays" toggle in `CalendarFilters` (default on).
- Vacation dialog: no change (display only).

**Verify:** unit + integration tests; browser check of month/week/list views in both themes and phone width; a state with a regional holiday.

## Phase 2 — Packing lists (M) ✅ done 2026-11-16

**Model (own collections, `householdId` + timestamps):**
- `PackingTemplate { name, items: [{ text, perPerson: boolean, section }], createdBy }` (embedded items, max ~300).
- `PackingList { name, vacationId: CalendarItem|null, travellerIds: [Membership], items: [{ _id, text, memberId|null, section, checked, checkedBy, checkedAt }], createdBy, archivedAt|null }`.
- A few seeded starter templates (e.g. "Weekend trip", "Summer holiday", "Skiing") created lazily, editable/deletable like shopping categories.

**Domain (`domain/packing.ts`, pure, tested):** build a list from a template and travellers (per-person items are copied once per traveller with `memberId`; shared items once); progress per person; "save list as template".

**API (`/api/households/:hid/packing/…`):** templates CRUD; lists CRUD; add/edit/remove/check items; `POST lists/:id/to-shopping` (unchecked items → a chosen shopping list, using the existing merge); archive/restore. Delete: creator or managers (`canDeleteShared`). Live topic `'packing'`. Integration tests.

**Client:**
- New nav entry and page `/packing`: lists (active, archived), templates tab; list view grouped by section and by person ("Anna 8/12"), check items, add items, "Add unchecked to shopping list".
- Vacation entry (`OccurrenceDialog` for `vacation`): "Packing list" → open the linked list, or create one (pick a template; travellers = the vacation's members). Deleting a vacation unlinks the list, it stays.
- **Built differently:** no "by person" grouping view; instead a filter (Everything / Shared / each person, with counts) and an owner chip on each item. Changing travellers isn't in the UI. Added 2026-11-16 (user request): amounts per item (fixed or per day with a cap, from the trip length) and an item edit dialog (see HANDOFF decisions).
- **Follow-ups (user requests 2026-11-16, done):** amounts per item (fixed or per day with a cap, from the trip length; lists store `days`), item edit dialog, travellers can be added/removed later (new ones get the personal items), 9 starter templates delivered per key (`Household.packingStarters`). See HANDOFF → Decisions.

**Verify:** tests; browser check of creating from a vacation, per-person items, ticking live in two browsers, shopping hand-over.

## Phase 3 — Installable app (S) ✅ built 2026-12-06 (user picked it that day)

**As built** (app choices unless noted):
- `vite-plugin-pwa` 2.0.0 + Workbox 7.4.1, pinned exactly; `injectManifest` with `src/sw.ts` (own `tsconfig.sw.json`, WebWorker types; excluded from `tsconfig.app.json`). Off in `vite dev` (the register hook is a no-op stub there).
- Precache: `**/*.{js,css,html,svg,png,woff2}` (16 files, ~2.1 MB). `maximumFileSizeToCacheInBytes` 4 MiB: the plugin **fails the build** when a file is over it, so the shell can't be cached without its script. Route splitting (performance work) would shrink it.
- Navigation fallback to `/index.html` except `/api/`, `/uploads/`, `/socket.io/`; `/uploads/` images cache-first (`uploads`, 200 entries, 30 days; safe because every upload gets a new random file name). No API response is ever cached.
- Manifest: name/short name "Hearth", **start URL `/`** (not `/calendar` as planned: the home page is the household overview now), `display: standalone`, theme/background `#171F1C` (the default dark theme). The page keeps `<meta name="theme-color">` in step with the chosen theme (`theme-provider.tsx`, reads `--background`).
- Icons from `favicon.svg`, committed in `public/`: `pwa-192x192.png`, `pwa-512x512.png` (rounded tile), `maskable-512x512.png` (full bleed, art at 80 %), `apple-touch-icon-180x180.png` (opaque). Rendered once with the backend's sharp; regenerate the same way if the favicon changes.
- Update flow: `components/UpdatePrompt.tsx` registers the worker (`registerType: 'prompt'`), checks for a new version hourly while open, and shows a lasting toast "A new version of Hearth is ready." with **Reload**; nothing switches on its own. Fixed 2026-12-12 (user report, Android installed app: the message closed and came back after the next reload): "Reload" now first checks for the newest version and starts that one. Before, it started the version found earlier, which a later deploy had already superseded (an installed app stays suspended in the background, where the hourly check doesn't run), so the next one was found right after the reload. Offline it starts the waiting version as before. Verified in Edge at phone size: found while open, a second deploy meanwhile, a second window open, offline.
- Caddy (`site.caddy`): `Cache-Control: no-cache` for everything except `/assets/*` (immutable) and backend paths (which keep their own headers). nginx unchanged.
- Offline (until phase 4): pages open from the cache and show the app's existing "Can't reach the server. Check your connection." with "Try again".

**Verified 2026-12-06** against the production web image (Caddy, real CSP) on the dev network, Edge via playwright-core, 25/25: worker controls the page; shell, icons and manifest precached (nothing in the worker's list missing); Chromium installability check clean (persistent profile; incognito is never installable); deep link `/calendar` works; no `/api` in any cache; offline deep link serves the shell and `/api` fails as a network error; theme-color #F7F2EA (Linen) / #171F1C (Dark); after changing `sw.js` on the server the toast appears, the new version waits, Reload activates it and reloads; phone 390 no horizontal scroll; no CSP violations or console errors. Headers: SPA pages, `sw.js`, manifest, icons `no-cache`; `/assets/*` immutable; `/api` untouched. Test user deleted (204). **Not tested:** real install on Android/desktop Chrome and iOS "Add to Home Screen" (needs HTTPS on a device: try on production after the deploy).

Precache note: Workbox skips files over 2 MiB (`maximumFileSizeToCacheInBytes`) with only a build warning; the main JS chunk was 1.79 MB on 2026-11-16. Raise the limit (or split routes) so the app shell is never cached without its main script.

Note for whoever starts it: the user’s production server runs behind its own nginx (`compose.nginx.yaml`); the service worker and manifest are served by Caddy inside the stack, so nginx needs no change, but `site.caddy` gets the cache headers below.

- `vite-plugin-pwa` in **injectManifest** mode (own service worker, needed for push in phase 5): web app manifest (name "Hearth", theme/background colors from the design tokens, `display: standalone`, start URL `/calendar`), icons 192/512 + maskable + Apple touch icon (PNG, generated once from `favicon.svg` and committed).
- Service worker: precache the built app shell; navigation fallback to `index.html`; **never** cache `/api`, `/socket.io`; recipe photos/avatars from `/uploads` with a small cache-first runtime cache.
- Update flow: a new version waits; toast "New version available — Reload" (`registerType: 'prompt'`). This also fixes stale app versions after a deploy.
- Caddy (`site.caddy`): `Cache-Control: no-cache` for `/sw.js`, `/manifest.webmanifest` and **every SPA page** (currently only `/` and `/index.html` get it; deep links like `/calendar` don't).
- Development: service worker off in `vite dev` (avoids stale caches while developing); tested against the production build.

**Verify:** Lighthouse/Chrome "installable" check; install on Android/desktop Chrome; iOS "Add to Home Screen"; update prompt after a rebuild; CSP still clean.

## Phase 4 — Offline shopping list (M)

- **Persisted cache:** `@tanstack/react-query-persist-client` with an IndexedDB persister; only the shopping queries (lists, items, categories) and `me` are persisted; cache key includes the build version; **cleared on logout** and when the account changes.
- **Starting offline:** `RequireAuth` treats a network error (not a 401) as "offline": it uses the persisted `me` and shows the app with an offline banner instead of the "try again" screen. Other pages show "Not available offline".
- **Queued changes:** shopping mutations get `mutationKey`s with `setMutationDefaults` so paused mutations survive a reload and resume when back online; one serial scope per list (`scope: { id: 'shopping:<listId>' }`) keeps them in order. Optimistic updates for add, edit, check/uncheck (explicit `checked` value, already how the API works), delete, clear basket.
- **Items added offline** get a temporary id and a "waiting to sync" marker; later queued changes to them resolve the real id from the add result. After the queue drains, the list is refetched (the server may have merged an added item into an existing one).
- **Failures:** a queued change that fails for good (404/409/validation) is dropped and reported in a toast with the item name; nothing fails silently.
- Socket reconnect already refetches; keep that.

**Verify:** unit tests for the queue/temp-id logic; Playwright with `context.setOffline(true)`: open list, go offline, add/check/delete, reload while offline, go online, compare with a second browser; conflict case (item deleted elsewhere while offline).

## Phase 5 — Push notifications: setup and settings (M)

- **Server:** `web-push` library; env `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` or site URL) for backend and worker (optional; push disabled without them). Generated with `npx web-push generate-vapid-keys`; documented in DEPLOY.md and `.env.production.example`.
- **Model `PushSubscription`** `{ userId, endpoint (unique), keys: { p256dh, auth }, label (browser/device), lastSuccessAt, failures }`. Subscriptions belong to the account (all households). 404/410 from the push service deletes the subscription; repeated failures disable it.
- **Account settings** `User.notifications: { emailDigest: true, push: { choresDue: true, reminders: true, assigned: true, shopping: false } }` (defaults are an app choice).
- **API:** `GET /api/account/push/key`, `POST /api/account/push/subscriptions` (subscribe this device), `DELETE …/:id`, `GET` (my devices), `POST …/test` (test push), `PATCH /api/account/notifications`.
- **Client:** Account → **Notifications**: "Enable on this device" (asks permission only on that click), device list with remove, per-kind switches, e-mail digest switch, "Send test notification". iOS hint: push only works after "Add to Home Screen" (iOS 16.4+). Service worker shows notifications and opens the right page on click (`/chores`, `/shopping-list?list=…`, `/calendar?…`).
- Payloads are small (title, short text, URL); they're end-to-end encrypted by Web Push.

**Verify:** integration tests (subscribe, unsubscribe, settings, auth); test push in Chrome/Firefox; removal of dead subscriptions.

### Phase 5 as agreed with the user (2026-12-08): foundations + "Anschnuffeln"

The user asked for a way to test push: Board → **Anschnuffeln**. Settled in a grilling round (user decisions):
- **Scope:** phase 5 *without* the per-kind switches and the e-mail digest switch (they come with phase 6): VAPID keys (optional; without them "Push isn't set up on this server"), device subscriptions per account, dead ones removed, Account → **Notifications** ("Enable on this device", device list with remove, "Send test notification", one switch **Anschnuffeln**, on by default).
- **Board → Anschnuffeln** (permanent, playful): pick a member, press "Anschnuffeln", every device they turned on gets "Ada hat dich angeschnuffelt 🐼". Name and notification text German, the rest English.
  - The tab offers "Turn on notifications on this device" when needed; permission is asked only on that click; iOS hint (Add to Home Screen, iOS 16.4+).
  - All members listed; disabled with the reason: "No account" (profile), "Hasn't turned on notifications", "Notifications off" (muted). You can pick yourself.
  - At most once per 30 s per sender → recipient (countdown on the button, enforced on the server).
  - Honest result: "Sent to 2 devices" / not turned on / subscription expired.
  - Tapping the notification opens Board → Anschnuffeln **with the sender picked** (sniff back); the household is named and switched to when the recipient has several. Nothing stored.
  - Expires after 1 hour; a newer sniff from the same person replaces the older one (Web Push `Topic`).
- **Household switch** Settings → Motivation → Anschnuffeln (owners/admins, on by default).
- **Production:** optional `VAPID_*` in compose + `.env.production.example` + DEPLOY.md; the user generates the keys on the server. Dev keys in the local `.env`.

App choices: `web-push` 3.6.7 (4.0 is ESM-only without types; the backend is CommonJS), device name from the user agent, no in-app toast (always the system notification), cooldown kept in memory (single backend), tab `/board?tab=sniff`.

**As built (2026-12-08; app choices):**
- Endpoints are only accepted on the browsers' push services (FCM, Mozilla, WNS, Apple; https, no port/credentials), because the server POSTs to them (no SSRF via a crafted subscription).
- A browser subscribing under another account moves to it (one endpoint, one owner). Signing out removes this browser's device (server + browser unsubscribe, best effort). Deleting the account deletes its devices.
- A device is dropped when the push service says it's gone (404/410) or after 5 failed sends in a row.
- The notification's tag is the Topic (`sniff-<memberId>`), so a newer sniff from the same person also replaces the shown one. Tapping focuses an open Hearth window and navigates it (or opens one).
- No per-kind switches yet besides Anschnuffeln; the e-mail digest switch also waits for phase 6.

**Verified (2026-12-08):** backend 764 tests (new: `push.int.test.ts` 15 incl. not configured → 503, SSRF endpoints refused, own devices only, moving device, gone/failing removal, account deletion, mute; Anschnuffeln statuses, message/URL/TTL/Topic, cooldown 429 + Retry-After, self, refusals with reasons, household name with several households, strangers 404, household switch 403 for members/`SNIFF_OFF`); domain tests (`sniff.test.ts`, `env.test.ts`); frontend 252 unit tests. Browser (production web image, headless Edge, two users, **real Web Push via WNS**), 23/23: tab next to Pinboard | Chat, Ben not pickable until he turns on notifications, his device subscribes, Ada sees "Ready" live, sniff → toast "Ben was sniffed 🐼 / Sent to 1 device", countdown 30 s, the notification arrives on Ben's device ("Ada hat dich angeschnuffelt 🐼", "Tippe, um zurückzuschnuffeln."), its URL opens the tab with Ada picked, second sniff → 429, Account lists "This device", test notification arrives, mute → "Notifications off" live for Ada, household switch off → tab disappears live, axe clean (Account, Anschnuffeln), phone 390 without horizontal scroll, sign-out removes the device; no console errors. Not tested: Firefox/Safari/iOS push, tapping a real OS notification (the click handler navigates to the same URL the test opened).

## Phase 6 — Push notifications: what gets sent (M)

- **Chores due / overdue** and **reminders**: in the worker's daily run at 08:00 local, next to the e-mail digest (own per-person-per-day claim, so it's sent once even with two workers): e.g. "3 chores today, 1 overdue" / "Tomorrow: Anna's birthday". Respects `emailDigest` for the e-mail.
- **Assigned to me:** after a chore is created/edited with new assignees (not the person who did it), and when a rotation makes it someone's turn after a completion: "It's your turn: Bathroom". Sent from the backend right after the change is saved (best effort, logged).
- **Shopping changes:** bundled per list and person: the first addition starts a 2-minute window, then one push "Anna added 5 items to Groceries" to the other members who turned it on (in-memory timer; fine for the single-backend setup, see HANDOFF). Uses the Web Push `Topic` header so newer bundles replace older ones on the device.
- Domain helpers (pure, tested): who gets notified for a change, message texts, bundling.

**Verify:** unit tests for recipients/texts/bundling; integration tests with a fake push sender; end-to-end in a browser with real push on the dev setup.

### Phase 6 as agreed with the user (2026-12-11)

User decisions: **all three kinds** (shopping additions, it's your turn / assigned, daily chores & reminders); shopping bundled in a **2-minute window**; **every kind on by default**, one switch each on Account → Notifications; shopping goes to **everyone else** in the household (never the person who added).

Design (app choices):
- `User.notifications` = `{ sniff, shopping, turns, daily, emailDigest }`, all default true; `PATCH /api/account/notifications` takes any subset. `emailDigest: false` stops the reminder e-mail (closes "e-mail reminder switch" from HANDOFF Open/next 2).
- **Shopping** (web process, in memory): per list and person, the first addition starts a 2-minute bundle of item ids; at the end, the items still on the list and not in the basket are counted: "Anna added 5 items to Groceries" / "Milk, Eggs, Bread +2". Items added straight into the basket (undo of "clear") don't count. Each bundle is its own notification (no Topic replacement: a newer bundle would hide the older one's items). A backend restart drops open bundles.
- **Your turn**: around every chore write (create, edit, move/reassign, done/skip/undo, restore) the people on the chore's *next open occurrence* (overdue up to 30 days back, up to 5 weeks ahead) are compared before and after; people newly on it get "It's your turn: Bathroom" with the due day, except the person who made the change. Covers new chores, edits that add people, rotation after a completion, "give to …" on the next one. Sent after the response (best effort, logged). Topic/tag per chore, so a newer one replaces the older.
- **Daily** (worker, own claim per person and day like the digest): at 08:00 local, for people with a device: my open chores due today + overdue (assigned to me or to nobody, my part not done) in all households, plus today's reminders; nothing due = no push.
- Tapping opens the page with `?household=<id>`; the household switch from the URL moves from the Board to the app shell, so every notification link works with several households.

**As built (2026-12-11, committed as `61137ae`):** `domain/notify.ts` (kinds + `wants`, texts, `newlyOnTurn`, bundle/turn windows); `push/notifyMembers.ts` (`notifyAccounts`: drop switched-off people, name the household only for people in several); `push/shoppingNotifier.ts` (bundle, re-reads the items at send time; wired through `createShoppingService({ added })`, so recipe/packing "add to list" count too); `push/turnNotifier.ts` (`watch()` before the write, background compare after; wired in `calendarRoutes` for create, edit, restore, occurrence change/remove, done/skip/undo); `push/dailyPushJob.ts` in the worker (claim per person/day in `DailyPush`, same schema as `ReminderDigest` via `models/daySendSchema.ts`, `claimDay` shared). Texts: English. TTLs: shopping 6 h, turns 12 h, morning 8 h (app choices). The worker now gets the `VAPID_*` variables in both compose files. Client: `NOTIFICATION_SWITCHES`/`EMAIL_SWITCH` in `features/push/format.ts`, `KindSwitch` in `NotificationsSection` (groups "Push notifications" / "E-mail"), `features/households/useHouseholdFromUrl.ts` in `AppLayout`.

Not covered (app choices): "this and following" splits a series into a new chore whose turns aren't compared; a turn more than 5 weeks ahead isn't announced; a backend restart drops open shopping bundles; "Due today/tomorrow" in a turn notice is counted in the chore's time zone, not the recipient's (only differs for someone in another zone; review finding 8, left as is).

**Verified (2026-12-11):** backend 797 tests (new: `domain/notify.test.ts` 17, `push/notifications.int.test.ts` 9: settings, bundle to everyone else once / switch off / removed and basket items left out, new chore → others only, rotation → next person and back, "each of them" no repeat, turn switch, morning push from 08:00 once a day with overdue first / nothing due / switch; digest e-mail switch); frontend 272. Browser (production web image + dev backend/worker, headless Edge, **real Web Push via WNS**), 15/15: two devices subscribe; 4 push switches + 1 e-mail switch all on, "Morning summary" off with toast and kept after reload; axe clean; phone 390 no horizontal scroll; Ada creates a chore for Ben → Ben's device "It’s your turn: Water the plants" / "Due today", Ada nothing; Ada adds Milk + Eggs → nothing for 100 s, then "Ada added 2 items to Groceries" / "Milk, Eggs" after 121 s, Ada nothing; Ben looking at another household opens the notification link → Ada's household and the list, `household` dropped from the URL; worker (Ben's browser in Tokyo, past 08:00 there) → "1 chore today" / "Take out bins"; no page errors. Test users deleted.

**Review fixes (2026-12-11):** deleting an account also deletes its morning-push days; a claim error or a push service that reaches no device marks the morning push failed, so a later run tries again (up to 3 attempts); reminder and morning-push jobs in the worker fail independently; turn notices skip households without any device and a failed "before" lookup sends nothing; changing one switch no longer overwrites the others in the client cache; each switch is labelled by its title. Flaky tests: the shopping bundle tests used a 150 ms window that a slow full-suite run could split (now 1000 ms) and fixed 200 ms sleeps (now wait until pushes settle). Backend 800, frontend 272.

**Urgency (2026-12-12, user decision after a report that notifications only arrived on opening the app):** every push is sent with `Urgency: high` (`pushSender.ts`; web-push's default is "normal", which Android may hold back in Doze until the phone wakes). Allowed because every push shows a notification. Test: `push/pushSender.test.ts`. Not verified on a real Android phone in Doze. If notifications are still late, check the phone's battery settings for the browser. Checked with real WNS: a high-urgency push to a fresh subscription is shown.

**Re-subscribe on start (2026-12-12, user decision):** browsers can drop or replace a subscription without telling the app (iOS after updates, Edge's 30-day WNS channels, Firefox expiry), and the server deletes one reported gone. On each app start (`useKeepThisDeviceSubscribed` in `AppLayout`, once per page load) the client compares and repairs: no subscription in the browser → subscribe again and send it; not on the server → send the same one again; sent again before and gone once more (dead), or made with another server key → replace it. Replacing is the last resort (it changes the device's address; while testing in headless Edge a push to a just-replaced subscription wasn't seen within 30–40 s, but later runs showed WNS sometimes takes longer than that for any push, so this may only have been a delay). Re-sent endpoint in localStorage `hearth.push.resent`. Only where notifications were switched on **in this browser for this account** (localStorage `hearth.push.account`, set by "Turn on", cleared by removing this device and by sign-out) and permission is still "granted", so switching off or signing out is never undone and no prompt ever appears. Devices switched on before this are adopted when their subscription is on the server. App choice: a device removed from another device's list comes back the next time it opens Hearth (removing it on the device itself stops it). Decision logic: `features/push/keepSubscribed.ts` + tests. Verified (production web image, headless Edge, real WNS): switching on stores the account; server copy deleted → the next start sends the same subscription again; browser subscription dropped → the next start subscribes and sends it; a device from before is adopted unchanged; switching off and signing out stay off after restarts and a new sign-in; a refused `subscribe()` is logged as a warning and repaired on a later start; no page errors. Pushes to the repaired subscriptions were accepted by WNS (201); whether and when headless Edge showed them varied between runs (seconds, > 40 s, or not within 90 s, also for an unchanged subscription), so delivery timing there is not a verdict on the code. Frontend 279 tests. Not covered: no `pushsubscriptionchange` handler in the service worker yet; Safari may refuse `subscribe()` without a tap (then nothing changes, the switch shows "off" as before; not tested on iOS).

**Chat and board pushes (2026-12-13, user decisions):** two more kinds with their own switches, "Chat" and "Board" (on by default, like the others). **Chat** (`push/chatNotifier.ts`): the first new message in a household starts a 1-minute bundle (`CHAT_BUNDLE_MS`); then every other member with a device gets one notification about the messages they **still haven't read** (`Membership.chatReadAt`, set while the chat is on screen), nothing if they read them meanwhile or only wrote themselves. "Ada" + "Bring bread (+1 more)"; several writers "Ben, Ada" + "Ben: …"; "(+N more)" counts all their unread messages (up to 100). Removed messages aren't announced. One notification per household (tag/Topic `chat-<hid>`, replaced by the next), TTL 12 h, opens `/board?tab=chat`. **Board** (`push/boardNotifier.ts`): a new note ("Ada posted a note" + text) or poll ("Ada started a poll" + question) goes at once to everyone else; votes, closing and results don't notify (user decision). Tag `post-<id>`, TTL 24 h, opens `/board`. Texts clipped to 120 characters on one line (`domain/notify.ts`). App choices: the TTLs, the clip length, chat bundles per household (not per writer). Verified: backend 811 tests (new: `notify.test.ts` chat/board texts, `notifications.int.test.ts` 5: bundle + read meanwhile + own + switch, several writers + next bundle counts all unread, removed message, note at once + switch, poll question); frontend 279. Browser (production web image, headless Edge, **real WNS**): Ben's phone-sized Account shows "Chat" and "Board" on, axe clean, no horizontal scroll; Ada's note shown on Ben's device after ~1 s; two chat messages → nothing for 45 s, then one "Ada" / "Bring bread (+1 more)" after ~59 s; its link opens Board → Chat of the household with both messages (screenshot; the automated check's locator missed it); no page errors. Not covered: a chat bundle is lost if the backend restarts inside the minute (like shopping).

**Review fixes (2026-12-13):** a chat notification that replaces the household's previous (maybe unread) one alerts again (`renotify: true` in the message, passed on by `sw.ts`; Chromium only, others replace silently); a bundle is delivered to everyone in parallel (`Promise.allSettled`; one slow push service or failing query no longer holds up or stops the rest), with settings and household counts loaded once (`wantingAccounts` in `notifyMembers.ts`, shared with `notifyAccounts`). Re-subscribe on start: a browser that doesn't report the server key no longer gets its subscription replaced on every start, and replacing deletes the old server entry first. New tests: another household and a profile, votes and closing a poll, leaving and deleting the household during a bundle. Known and left (app choices): a message written while a bundle is being sent can be announced twice (the second replaces the first); the title names only this bundle's writers while "(+N more)" counts all unread.

**Reliability follow-ups (2026-12-13, user's pick of items 5, 7, 8):**
- **Only refusals count against a device** (`pushSender.ts` → `'sent' | 'gone' | 'failed' | 'unavailable'`): 404/410 deletes it at once as before; another 4xx (except 429) is a refusal and counts towards `MAX_PUSH_FAILURES` (5); a network error, 429 or 5xx is an outage of the push service and changes nothing (neither counts nor resets). Before, a few hours of push-service trouble could delete every device. Responses still report outages under `failed`. Tests: `pushSender.test.ts` (403 / 429 / 500 / 503 / network), `push.int.test.ts` (1 refusal + 8 outages → device kept, failures 1).
- **Settings help** (`NotificationsSection.tsx`): a device's line says "last sent" (when Hearth last handed a notification to the push service, not when it was shown), and a closed "Notifications late or not arriving?" section under "Send test notification" lists what to check: open Hearth once, what "last sent" means and the permission, Android battery "Unrestricted" / sleeping apps, iPhone Home Screen + Focus + Scheduled Summary, on a computer Chrome/Edge must be running. App choice: the wording and that it starts closed.
- **Update check on return and progress after "Reload"** (`UpdatePrompt.tsx`): besides the hourly check, coming back to the app checks for a new version if the last check is more than 10 minutes old (a suspended installed app's timers don't run). Tapping "Reload" turns the message into "Updating Hearth…" (the action calls `event.preventDefault()`, otherwise sonner removes the toast after the click and with it the progress toast, which shares its id); if nothing has reloaded after 15 s, or starting the new version fails, it says to close Hearth completely and open it again. App choices: 10 minutes, 15 seconds.

Verified: backend 815 tests (in the container), build clean; frontend 280 tests, typecheck/build clean, lint = the 6 known warnings. Browser (production web image, headless Edge, phone size), 12/12: test push accepted, device shows "last sent", help starts closed and opens with the keyboard, no horizontal scroll, axe clean with the help open; with the page clock: back after 5 minutes → no check, back after 11 minutes → the new version is offered; "Updating Hearth…" appears after the tap, the page reloads into the new version, nothing waiting afterwards, no page errors. Headless tabs don't fire `visibilitychange` on switching, so leaving and returning was simulated by dispatching the event. Not tested on a real phone.

## Order and size

1 (S) → 2 (M) → 3 (S) → 4 (M) → 5 (M) → 6 (M). Phases are independent except 4–6 needing 3, and 6 needing 5. Each ends with tests, a browser check and a HANDOFF update.

## Deployment notes

- Phase 3+: nothing to change in nginx; the service worker must be served from the site root (it is).
- Phase 5: new optional env vars (VAPID keys) in `.env.production`; the backend and worker need outbound HTTPS to the push services (they already have it for recipe import).
