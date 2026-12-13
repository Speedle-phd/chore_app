import { Temporal } from 'temporal-polyfill'
import { formatEuro, MONEY_CATEGORY_LABELS, type MoneyCategory } from './money'

/**
 * Push notifications beyond Anschnuffeln (PWA plan phase 6, as agreed 2026-12-11): which kinds
 * there are, what they say, and who gets them. Texts are English like the app (Anschnuffeln's
 * are German on purpose).
 */
export const NOTIFICATION_KINDS = ['sniff', 'shopping', 'turns', 'daily', 'chat', 'board', 'money', 'emailDigest'] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]
export type NotificationPrefs = { [K in NotificationKind]?: boolean | null | undefined }

/** Every kind is on until the person switches it off (user decision). */
export const wants = (prefs: NotificationPrefs | null | undefined, kind: NotificationKind) => prefs?.[kind] !== false

export const notificationSettings = (prefs: NotificationPrefs | null | undefined) =>
   Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, wants(prefs, k)])) as Record<NotificationKind, boolean>

/** The first addition to a list starts a bundle; it's sent this much later (user decision). */
export const SHOPPING_BUNDLE_MS = 2 * 60_000

/** Shown names in a bundle; the rest is counted. App choice. */
const SHOWN = 3

const someOf = (names: string[]) => (names.length > SHOWN ? `${names.slice(0, SHOWN).join(', ')} +${names.length - SHOWN}` : names.join(', '))

/** "Anna added Milk to Groceries" / "Anna added 5 items to Groceries" + "Milk, Eggs, Bread +2". */
export function shoppingMessage(input: { from: string; listName: string; names: string[]; householdName: string | null }) {
   const { from, listName, names, householdName } = input
   const what = names.length === 1 ? names[0] : `${names.length} items`
   const body = [names.length > 1 ? someOf(names) : null, householdName].filter(Boolean).join(' · ')
   return { title: `${from} added ${what} to ${listName}`, body }
}

/** The first new chat message starts a bundle; it's sent this much later (user decision 2026-12-13: about a minute). */
export const CHAT_BUNDLE_MS = 60_000

/** Longest piece of a message or note shown in a notification. App choice. */
const CLIP = 120

const clip = (text: string) => {
   const flat = text.replace(/\s+/g, ' ').trim()
   return flat.length > CLIP ? `${flat.slice(0, CLIP - 1).trimEnd()}…` : flat
}

/**
 * Chat messages someone hasn't read: "Ada" + "See you at 7 (+2 more)"; from several people
 * "Ada, Ben" + "Ada: See you at 7 (+2 more)". `authors` newest first; `unread` counts all of
 * their unread messages, the latest included.
 */
export function chatMessage(input: { authors: string[]; latest: { from: string; text: string }; unread: number; householdName: string | null }) {
   const { authors, latest, unread, householdName } = input
   const text = `${authors.length > 1 ? `${latest.from}: ` : ''}${clip(latest.text)}${unread > 1 ? ` (+${unread - 1} more)` : ''}`
   return { title: someOf(authors), body: [text, householdName].filter(Boolean).join(' · ') }
}

/** "Ada posted a note" + the note / "Ada started a poll" + the question. */
export function boardMessage(input: { from: string; kind: 'note' | 'poll'; text: string; householdName: string | null }) {
   const title = input.kind === 'poll' ? `${input.from} started a poll` : `${input.from} posted a note`
   return { title, body: [clip(input.text), input.householdName].filter(Boolean).join(' · ') }
}

/** "Ada added Groceries: 42,10 €" + "Your share 21,05 € · Weekly shop" (no share line when they only paid). */
export function moneyMessage(input: { from: string; category: MoneyCategory; amountCents: number; shareCents: number; title: string; householdName: string | null }) {
   const share = input.shareCents > 0 ? `Your share ${formatEuro(input.shareCents)}` : null
   return {
      title: `${input.from} added ${MONEY_CATEGORY_LABELS[input.category]}: ${formatEuro(input.amountCents)}`,
      body: [share, clip(input.title), input.householdName].filter(Boolean).join(' · '),
   }
}

/** Overdue occurrences this far back still count as "your turn" (like the agenda). */
export const TURN_LOOKBACK_DAYS = 30
/** Turns further ahead aren't announced (a monthly rotation still is). App choice. */
export const TURN_AHEAD_DAYS = 35

/** People who are on the chore's next open occurrence now and weren't before, except whoever made the change. */
export function newlyOnTurn(before: readonly string[], after: readonly string[], actorMemberId: string): string[] {
   return [...new Set(after)].filter((id) => id !== actorMemberId && !before.includes(id))
}

const dayLabel = (date: Temporal.PlainDate, locale: string) => date.toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short' })

/** "It's your turn: Bathroom" + "Due today" / "Due tomorrow" / "Due Fri, 12 Dec" / "Overdue since Mon, 8 Dec". */
export function turnMessage(input: { title: string; due: string; today: string; householdName: string | null; locale?: string }) {
   const due = Temporal.PlainDate.from(input.due)
   const today = Temporal.PlainDate.from(input.today)
   const locale = input.locale ?? 'en-GB'
   const order = Temporal.PlainDate.compare(due, today)
   const when =
      order < 0 ? `Overdue since ${dayLabel(due, locale)}` : order === 0 ? 'Due today' : due.equals(today.add({ days: 1 })) ? 'Due tomorrow' : `Due ${dayLabel(due, locale)}`
   return { title: `It’s your turn: ${input.title}`, body: [when, input.householdName].filter(Boolean).join(' · ') }
}

export type DailyReminder = { title: string; leadDays: number; age: number | null }

const reminderLine = (r: DailyReminder) => {
   const title = r.age !== null && !r.title.includes(String(r.age)) ? `${r.title} (${r.age})` : r.title
   const when = r.leadDays === 0 ? 'Today' : r.leadDays === 1 ? 'Tomorrow' : `In ${r.leadDays} days`
   return `${when}: ${title}`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The morning push: my chores (overdue first) and today's reminders. null = nothing to say,
 * nothing is sent.
 */
export function dailyMessage(input: { today: string[]; overdue: string[]; reminders: DailyReminder[] }) {
   const { today, overdue, reminders } = input
   if (!today.length && !overdue.length && !reminders.length) return null
   const title =
      today.length && overdue.length
         ? `${plural(today.length, 'chore')} today, ${overdue.length} overdue`
         : today.length
           ? `${plural(today.length, 'chore')} today`
           : overdue.length
             ? plural(overdue.length, 'overdue chore')
             : 'Coming up'
   const chores = [...overdue, ...today]
   const lines = [chores.length ? someOf(chores) : null, reminders.length ? someOf(reminders.map(reminderLine)) : null]
   return { title, body: lines.filter(Boolean).join('\n') }
}
