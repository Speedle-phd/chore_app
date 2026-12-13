/** Mirrors backend/src/domain/money.ts (categories, limits, split rounding) for the form and its preview. */
export const MONEY_CATEGORIES = ['groceries', 'household', 'rent', 'utilities', 'internet', 'insurance', 'leisure', 'transport', 'other'] as const
export type MoneyCategory = (typeof MONEY_CATEGORIES)[number]

export const CATEGORY_LABELS: Record<MoneyCategory, string> = {
   groceries: 'Groceries',
   household: 'Household',
   rent: 'Rent',
   utilities: 'Utilities',
   internet: 'Internet & phone',
   insurance: 'Insurance',
   leisure: 'Leisure',
   transport: 'Transport',
   other: 'Other',
}

export type SplitMode = 'equal' | 'shares' | 'exact'
export const MAX_AMOUNT_CENTS = 10_000_000
export const MAX_WEIGHT = 100
/** Server: backend/src/domain/moneyRecurring.ts */
export const REPEAT_UNITS = ['week', 'month', 'year'] as const
export type RepeatUnit = (typeof REPEAT_UNITS)[number]
export const MAX_INTERVAL = 12

/** EUR only (user decision), written the way the browser's language does. */
export const euro = (cents: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(cents / 100)

/**
 * Reads what someone typed as euros: "42", "42,1", "42.10", "1.234,56", "1,234.56", "€ 5".
 * A "," or "." before the last one or two digits is the decimal mark; before that, the other mark
 * may group thousands. Separators without a decimal part ("1.234", "5,123") mean different things
 * in different languages, so they're refused instead of guessed. Null when it isn't an amount.
 */
export function parseEuro(text: string): number | null {
   const t = text.replace(/[€\s\u00a0]/g, '')
   const match = /^(\d{1,3}(?:([.,])\d{3})*|\d+)(?:([.,])(\d{1,2}))?$/.exec(t)
   if (!match) return null
   const [, whole = '', group, mark, fraction] = match
   if (group && (!mark || group === mark)) return null
   const cents = Number(whole.replace(/[.,]/g, '')) * 100 + (fraction ? Number(fraction.padEnd(2, '0')) : 0)
   return Number.isSafeInteger(cents) ? cents : null
}

/** For an input field: "42,10" in German, "42.10" in English; no currency sign. */
export const euroInput = (cents: number) => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(cents / 100)

export type SplitPerson = { memberId: string; weight?: number; cents?: number }

/** Each person's part, the same way the server works it out (backend/src/domain/money.ts splitCents); null when incomplete. */
export function previewSplit(totalCents: number, mode: SplitMode, people: readonly SplitPerson[]): Map<string, number> | null {
   if (totalCents < 1 || people.length === 0) return null
   if (mode === 'equal') {
      const base = Math.floor(totalCents / people.length)
      const rest = totalCents - base * people.length
      return new Map(people.map((p, i) => [p.memberId, base + (i < rest ? 1 : 0)]))
   }
   if (mode === 'shares') {
      const weights = people.map((p) => p.weight ?? 0)
      if (weights.some((w) => !Number.isInteger(w) || w < 1 || w > MAX_WEIGHT)) return null
      const sum = weights.reduce((a, b) => a + b, 0)
      const parts = weights.map((w, i) => ({ i, cents: Math.floor((totalCents * w) / sum), remainder: (totalCents * w) % sum }))
      let rest = totalCents - parts.reduce((a, p) => a + p.cents, 0)
      for (const part of [...parts].sort((a, b) => b.remainder - a.remainder || a.i - b.i)) {
         if (rest === 0) break
         part.cents++
         rest--
      }
      return new Map(people.map((p, i) => [p.memberId, parts[i]?.cents ?? 0]))
   }
   return new Map(people.map((p) => [p.memberId, p.cents ?? 0]))
}

/** "2026-12" → "December 2026". */
export const monthLabel = (month: string) => new Date(`${month}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

/** `YYYY-MM` that many months before `month`. */
export function monthsBefore(month: string, count: number): string {
   const [y, m] = month.split('-').map(Number)
   const index = (y ?? 0) * 12 + (m ?? 1) - 1 - count
   return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** Today as `YYYY-MM-DD` in the browser's time zone. */
export const today = (now = new Date()) =>
   `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

type Dated = { date: string; createdAt: string }
export type Entry<E, P> = { kind: 'expense'; item: E } | { kind: 'payment'; item: P }

/** Expenses and payments together, newest first (by day, then by when they were entered), grouped by month. */
export function entriesByMonth<E extends Dated, P extends Dated>(expenses: E[], payments: P[]): { month: string; entries: Entry<E, P>[] }[] {
   const all: Entry<E, P>[] = [...expenses.map((item) => ({ kind: 'expense' as const, item })), ...payments.map((item) => ({ kind: 'payment' as const, item }))]
   all.sort((a, b) => b.item.date.localeCompare(a.item.date) || b.item.createdAt.localeCompare(a.item.createdAt))
   const groups: { month: string; entries: Entry<E, P>[] }[] = []
   for (const entry of all) {
      const month = entry.item.date.slice(0, 7)
      const last = groups.at(-1)
      if (last?.month === month) last.entries.push(entry)
      else groups.push({ month, entries: [entry] })
   }
   return groups
}

const UNIT_WORDS: Record<RepeatUnit, { one: string; every: string; many: string }> = {
   week: { one: 'Weekly', every: 'week', many: 'weeks' },
   month: { one: 'Monthly', every: 'month', many: 'months' },
   year: { one: 'Yearly', every: 'year', many: 'years' },
}

/** "Monthly", "Every 3 months"; `unitWord` for a picker: "week" / "weeks". */
export const repeatLabel = (unit: RepeatUnit, interval: number) => (interval === 1 ? UNIT_WORDS[unit].one : `Every ${interval} ${UNIT_WORDS[unit].many}`)
export const unitWord = (unit: RepeatUnit, interval: number) => (interval === 1 ? UNIT_WORDS[unit].every : UNIT_WORDS[unit].many)

/** "13 Jan 2027" for a `YYYY-MM-DD` date. */
export const dateLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * The split's people in their saved order first, then everyone else: the server gives odd cents to
 * the first people in the list, so saving an edit unchanged must keep the order.
 */
export function savedOrderFirst<T extends { id: string }>(people: readonly T[], savedIds: readonly string[]): T[] {
   const saved = savedIds.flatMap((id) => people.filter((p) => p.id === id))
   return [...saved, ...people.filter((p) => !savedIds.includes(p.id))]
}
