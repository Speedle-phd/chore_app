# Plan: Household money (Haushaltskasse)

Status: **chosen 2026-12-13** (feature 6 of [household-extras.md](household-extras.md)). All three phases done and committed (phase 1 in `596b582`, phases 2–3 and the review fixes in `af836b0`); four hearth-reviewer rounds, the last found nothing worth fixing.

## User decisions (2026-12-13)

- **Scope:** everything: the core (expenses, balances, settle up), unequal splits, categories with statistics, recurring expenses, and "add as expense" when the shopping basket is cleared.
- **Who:** every account in the household sees and uses it; profiles (no login, e.g. children) don't appear.
- **Editing:** the person who added an entry, plus admins and owners.
- **Extras:** receipt photos, and a push notification when a new expense is added.
- **Currency:** EUR only.
- **Categories:** a fixed set: Groceries, Household, Rent, Utilities, Internet & phone, Insurance, Leisure, Transport, Other.
- **Recurring:** added automatically on the due date.
- **Statistics:** per month and category, the household's total and my share.

## App choices (not user decisions)

- Amounts are integer **cents** everywhere (API, database, domain); the UI converts. Largest amount €100,000.00.
- **Splits:** *equal* (the cents that don't divide go one each to the first people in the list), *shares* (whole-number weights 1–100, largest-remainder rounding, so the parts always add up to the total), *exact* (amounts must add up to the total). The parts are computed on the server when saving and stored next to the input, so balances never depend on rounding at read time.
- **Balances:** paid minus owed per person, over all expenses and payments of the household. **Settle up** suggests transfers by matching the largest debt with the largest credit, repeatedly: at most one transfer fewer than the number of people with a balance. That isn't always the smallest possible number (that problem is NP-hard), but it's the usual approach. A suggestion becomes a **payment** ("Ben paid Ada €20") with one tap. Payments can also be entered by hand.
- **The payer** can be any account in the household (you can record that someone else paid). Whoever entered it is the "creator" (for editing rights).
- **People who leave** keep their entries; they show as "Former member" and their balance stays visible until it's settled. A payment can name them as long as they still have a balance. Deleting the household deletes all money data and receipts.
- **Push** (new switch "Money", on by default): a new expense goes to the others in its split, and to the payer if that isn't the person who entered it: "Ada added Groceries: 42,10 €" / "Your share 21,05 € · Weekly shop". Edits, payments and recurring entries don't notify (recurring ones would arrive every month).
- **Receipts:** one photo per expense, re-encoded to WebP and fitted inside 1600 × 1600 (not cropped). Unlike recipe photos, receipts are **not** public files: they're served only through `GET /api/households/:hid/money/expenses/:id/receipt` after the membership check (stored in `uploads/receipts`, the existing uploads volume).
- **Recurring:** weekly, monthly or yearly (every N), from a start date, optionally until an end date. Each due date counts from the start date, so the 31st becomes the 30th or 28th in shorter months without drifting. Due dates are reckoned in the creator's time zone. The worker adds each due expense once: a unique index on (recurring id, date) makes it safe to retry or run twice. Missed dates (worker down) are caught up, at most 12 per run.
- **Date** of an expense: a day (`YYYY-MM-DD`), defaulting to today; months in the statistics follow it.
- **Navigation:** its own page `/money`, linked from the **household menu** (with Members and Settings) and the phone menu. As a 7th header link it hid the household name completely at 1024 px and cut it at 1100 px (measured 2026-12-13), so it went into the menu; swapping it with a header link (e.g. Packing) is the user's call.

## Phases

### Phase 1: core (M)

- `domain/money.ts` + tests: `splitCents`, `balances`, `settleUp`, amount/split validation messages, the category list.
- Models `Expense` `{ householdId, createdBy, payerId, title, amountCents, category, date, split: { mode, people: [{ memberId, weight?, cents? }] }, shares: [{ memberId, cents }], receiptUrl, recurringId, … }` and `MoneyPayment` `{ householdId, createdBy, fromId, toId, amountCents, date, note }`.
- API under `/api/households/:hid/money`: `GET /` (entries of a month range + balances + suggestions + people), expense and payment create / edit / delete; only accounts; editing as decided; live topic `money`.
- Push kind `money` + "Money" switch.
- Page `/money`: balances with "Settle up" suggestions, entries grouped by month, add/edit dialog (amount, title, category, date, payer, split mode with per-person fields).
- Household deletion removes the money data.

**Phase 1 verified (2026-12-13):** backend 844 tests (new: `domain/money.test.ts` 20: equal/shares/exact rounding, refusals, balances, settle-up, euro format; `money/money.int.test.ts` 9: shares stored and balances/suggestions with live notice, month range, validation incl. profiles and other households, strangers 404, editing rights, someone who left, household deletion, push recipients/shares/switch, quiet edits and payments); frontend 307 (new `features/money/format.test.ts`: euro parsing incl. refusing "1.234"/"5,123", split preview = server rounding, months, grouping). Browser (dev stack, Edge, German locale, Ada desktop + Ben phone), 32/32: household name still visible at 1024 px and Money in the household menu; empty state; 42,10 € equal → preview 21,05 € each, toast, "You get back 21,05 €"; Ben (phone) "You owe 21,05 €", no menu on Ada's entry; exact split: "5,00 € left to split", refused with "The parts add up to 15,00 €, not 20,00 €.", Ben's balance updates live to 36,05 €; "Mark as paid" prefilled 36,05, dialog button on screen, both settled live, "Ben paid you"; edit shown live; deleting the payment brings the debt back; dark mode; Enter opens the dialog with focus in "What for", Escape closes it; Account shows the "Money" switch on; axe clean (dialogs, phone light, desktop dark); no horizontal scroll; no page errors. Test users deleted.

### Phase 2: statistics, receipts, basket (M)

- `GET /money/stats?months=12`: per month and category, household total and my share. Stats tab on the page (chart + table; keyboard and screen-reader accessible like the chores stats).
- Receipt upload/replace/remove on an expense, served via the authenticated route; deleted with the expense and the household.
- Shopping: after "Clear basket", the toast offers "Add as expense" and opens the expense dialog filled in (list name, Groceries, today, me as payer, everyone split equally).

**Phase 2 built (2026-12-13).** App choices on the way:
- **Statistics** are a tab on the Money page (`?tab=stats`): period 6 / 12 / 24 months (default 12, ending this month), tiles (household spent, your share with its percentage, household average per month), "Spending per month" as stacked columns (your share at the base, everyone else's above; keyboard/pointer read-out and a table like the chores chart), "By category" bars for the whole period or one month. Server `GET …/money/stats?from&to` (at most 36 months; `domain/money.ts moneyStats`).
- **Chart colours:** your share is solid `chart-1`, the rest an opaque tint of it (new token `--color-chart-1-soft`, 32 % chart-1 on the card colour), because the existing `chart-1`/`chart-2` pairs failed the colour-blindness / separation check in most themes. Validated in all 7 themes: separation ΔE 32–40 (normal and colour-blind). The tint is below 3:1 against the card, so every value is also given as text (status read-out, tooltip, table, category amounts).
- **Receipts:** one photo per expense, added/replaced/removed in the expense dialog (uploaded after the expense is saved; if only the photo fails, the expense is kept and a toast says so), by who entered it or admins/owners; anyone in the household views it (receipt button on the entry → dialog, "Open full size"). Served `private, max-age=86400` with a version in the URL; `RECEIPT_UPLOAD_DIR` (default `uploads/receipts`, the existing volume). Deleted with the expense and the household.
- **Basket → expense:** after "Clear basket", a card above the list asks "Paid for this shop?"; "Add as expense" opens the dialog with the list's name, Groceries, today, me as payer, all accounts split equally and the focus in the amount. It disappears after saving or "No thanks" (×); cancelling the dialog keeps it.

**Phase 2 verified (2026-12-13):** backend 849 tests (new: `moneyStats`/`monthRange` unit tests; integration: stats per month/category without payments, other member's share, 36/37-month limit, strangers 404; receipts: long receipt kept 1:6 inside 1600 px as WebP, household member can view with private caching, not under `/uploads`, signed out 401, other household 404, non-creator 403, replace removes the old file, remove, refused non-images, deleting the expense / the household deletes files); frontend 307. Browser (dev stack, Edge, German locale, Ada desktop + Ben phone), 28/28: stats tab from the URL, tiles 955,00 € / 470,00 € / 49 %, keyboard End/← read out "Dezember 2026: household 15,00 €, your share 0,00 €" and October, table 12 rows, categories Rent → Groceries → Leisure and for December only, 6 months → average 159,17 €, phone dark without horizontal scroll, receipt preview in the dialog, Ben sees the receipt at 300×600 (not cropped), signed out 401, basket cleared → offer → dialog prefilled with focus in the amount → added, offer gone, Ben sees the entry; axe clean (stats desktop light / phone dark, dialogs, receipt dialog, shopping); no page errors. Test users deleted; the dev uploads volume has no receipts left.

### Phase 3: recurring (M)

- Model `RecurringExpense` (template + schedule + next due), domain `dueDates(schedule, from, to)` + tests.
- Manage recurring entries on the Money page (list, add, edit, stop); the worker adds due expenses (idempotent).

**Phase 3 built (2026-12-13).** App choices on the way:
- **Schedule:** every 1–12 weeks / months / years from the first payment, optionally until an end date (inclusive). Every due date counts from the first payment (`domain/moneyRecurring.ts`, Temporal with `overflow: 'constrain'`): the 31st becomes the 30th or 28th/29th in shorter months and is back on the 31st afterwards; 29 February becomes 28 February.
- **Adding:** a new expense gets "Repeats, like a subscription or rent" in the expense dialog (date becomes "First payment", no receipt). Saving one that is due today adds today's expense at once; the worker (every 15 min, job `money/recurringJob.ts`) adds the rest on the due date in the time zone of who set it up (their account's zone, else Europe/Berlin). A first payment in the past starts from today: missed dates are never back-filled. After downtime the worker catches up, at most 12 dates per entry and run.
- **Never twice:** a unique index on (recurring entry, date) makes runs and edits idempotent, also when two runs overlap.
- **Added expenses** are ordinary expenses (editable/deletable one by one, receipt can be added), created as by who set it up, marked "Recurring" in the list. No push for them (they would arrive every month); the live update still refreshes open pages when saved in the app (the worker has no socket server, so worker-added ones show on the next load or refresh).
- **Editing** (who set it up, or admins/owners) applies from today on; expenses already added stay. **Stop** deletes the entry, added expenses stay. Shown in a "Recurring" section on the Overview tab (only when there is one): "Monthly · next 13 Jan 2027 · until …", ended ones last.
- Deleting the household deletes its recurring entries.

**Phase 3 verified (2026-12-13):** backend 863 tests (domain: due dates from the start, month ends, weeks/years, first on or after, due up to today with max and end, local date; integration: added today at once with `recurringId`, list with next due, live notice, no push; past first payment not back-filled; worker Berlin midnight, two overlapping runs add once; catch-up 4 weekly + 12 + 12, yearly, end date stops it, ended last; New York time zone; edit from today without a double, new amount next time, stop keeps expenses; creator/admin 200, member 403, strangers 404; validation (interval 0/13, unknown unit, invalid date, end before start, `date` field, profile payer, wrong exact split); household deletion), frontend 308. Browser (dev stack, Edge, German locale, Ada desktop + Ben phone), 27/27: "Repeats" shows interval/unit/until and hides the receipt, interval 0 refused, added Netflix monthly from today with today's expense marked "Recurring", Ben sees it without a menu (member), phone without horizontal scroll, edit dialog keeps values, 19,99 € every 3 months shows live on Ben's phone and adds no second expense today, Stop with explanation keeps the expense, axe clean (dialog, page light, dark with an end date), no page errors. Worker restarted on the dev stack: starts and runs without errors. Test users deleted, no recurring entries left.

**Review fixes (2026-12-13, hearth-reviewer over all three phases):**
- Someone leaving (or deleting their account) **ends the recurring expenses they pay or share in** (app choice: otherwise they would keep owing or being owed every month); they stay listed as "ended", added expenses stay.
- Editing keeps the split's saved order, so the odd cent doesn't move to someone else when an expense is saved unchanged (`savedOrderFirst`).
- "Add expense" on the Statistics tab switches to Overview and opens the dialog (it did nothing there).
- The worker moves an entry on only if its position and schedule are still the ones it read; an edit always writes its own next date.
- A receipt only replaces the file that was read; a lost race deletes the new file and answers 409.
- The page shows loading / retry for the household's members; the end-date error is tied to its date picker.
- Verified: backend 866, frontend 310; browser 10/10 (stats-tab button, odd cent kept, end-date error linked, axe) and the phase 3 script again 27/27.

**Second review round (2026-12-13):**
- Editing a recurring expense only takes current accounts (a one-off expense still keeps people who left): saving an entry that ended because someone left can't charge them again. The edit dialog leaves them out (payer falls back to me) and says that saving an ended entry starts it again.
- Deleting an expense deletes the photo of the record actually deleted; the receipt 409 path has a test.
- **Category icons** (user request): each category has an icon (`features/money/CategoryIcon.tsx`, lucide: cart, spray can, key, bolt, wifi, shield, ticket, bus, "more") on expense and recurring rows and in "By category"; decorative, the name is always written next to it.
- Verified: backend 867, frontend 310; browser scripts phase 2 28/28, phase 3 27/27, fixes 10/10.

**Third review round (2026-12-13):** no bugs; small points fixed:
- After saving a recurring expense the server checks again that everyone in it is still in the household; if someone left during the save it ends instead of charging them (a leave either lands before that check or ends the entry after the save).
- Editing an entry someone left says so ("Someone who left the household was taken out of this one. Check who pays and the split before saving.").
- An unknown category (an older app version after a new category is added) shows the "other" icon instead of breaking the page.
- Tests: the leave-during-save race, the restarted entry's stored payer and split; mocks restored in `finally`.
- Verified: backend 868, frontend 310; browser fixes script 13/13 (note shown, payer falls back to me, nobody ticked, axe).

**Fourth review round (2026-12-13):** nothing worth fixing; the race reasoning traced and confirmed. Optional, not done: let the leave-during-save test start today and assert no expense is added (and cover creating); move the "someone who left" note into the dialog description for screen readers. Accepted: a three-way race (edit with the leaver, the leave, a second edit without them) could end the second edit's entry.

Each phase ends with tests, a browser check (desktop + phone, light + dark, axe) and a HANDOFF update.
