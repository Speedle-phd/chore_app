# Plan: Household money (Haushaltskasse)

Status: **chosen 2026-12-13** (feature 6 of [household-extras.md](household-extras.md)). Phase 1 done (uncommitted); phases 2 and 3 next.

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

### Phase 3: recurring (M)

- Model `RecurringExpense` (template + schedule + next due), domain `dueDates(schedule, from, to)` + tests.
- Manage recurring entries on the Money page (list, add, edit, stop); the worker adds due expenses (idempotent).

Each phase ends with tests, a browser check (desktop + phone, light + dark, axe) and a HANDOFF update.
