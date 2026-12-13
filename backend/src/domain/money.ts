/**
 * Household money (plan docs/plans/household-money.md): splitting an expense, balances and
 * settling up. Pure: amounts are integer cents, people are membership ids, no clock, no database.
 */

/** Fixed categories (user decision 2026-12-13); the ids are stored, the labels are the app's. */
export const MONEY_CATEGORIES = ['groceries', 'household', 'rent', 'utilities', 'internet', 'insurance', 'leisure', 'transport', 'other'] as const
export type MoneyCategory = (typeof MONEY_CATEGORIES)[number]

export const MONEY_CATEGORY_LABELS: Record<MoneyCategory, string> = {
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

export const SPLIT_MODES = ['equal', 'shares', 'exact'] as const
export type SplitMode = (typeof SPLIT_MODES)[number]

/** Largest single amount, €100,000.00. App choice. */
export const MAX_AMOUNT_CENTS = 10_000_000
/** Largest weight in a "shares" split. App choice. */
export const MAX_WEIGHT = 100

/** One person in a split: `weight` for "shares", `cents` for "exact", nothing for "equal". */
export type SplitPerson = { memberId: string; weight?: number | undefined; cents?: number | undefined }
export type Share = { memberId: string; cents: number }

/** Money as shown in notifications and server messages (EUR only, user decision). */
export const formatEuro = (cents: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100)

/**
 * Splits `totalCents` among the people. The parts always add up to the total:
 * - equal: the cents that don't divide go one each to the first people in the list;
 * - shares: by weight, rounded down, the rest by the largest remainders (first in the list wins ties);
 * - exact: as given; they must add up to the total.
 */
export function splitCents(totalCents: number, mode: SplitMode, people: readonly SplitPerson[]): { shares: Share[] } | { problem: string } {
   if (!Number.isInteger(totalCents) || totalCents < 1 || totalCents > MAX_AMOUNT_CENTS) return { problem: `The amount must be between ${formatEuro(1)} and ${formatEuro(MAX_AMOUNT_CENTS)}.` }
   if (people.length === 0) return { problem: 'Pick at least one person to split with.' }
   if (new Set(people.map((p) => p.memberId)).size !== people.length) return { problem: 'Each person only once.' }

   if (mode === 'equal') {
      const base = Math.floor(totalCents / people.length)
      const rest = totalCents - base * people.length
      return { shares: people.map((p, i) => ({ memberId: p.memberId, cents: base + (i < rest ? 1 : 0) })) }
   }

   if (mode === 'shares') {
      const weights = people.map((p) => p.weight)
      if (!weights.every((w): w is number => Number.isInteger(w) && w !== undefined && w >= 1 && w <= MAX_WEIGHT)) {
         return { problem: `Shares are whole numbers from 1 to ${MAX_WEIGHT}.` }
      }
      const sum = weights.reduce((a, b) => a + b, 0)
      const parts = weights.map((w, i) => ({ i, cents: Math.floor((totalCents * w) / sum), remainder: (totalCents * w) % sum }))
      let rest = totalCents - parts.reduce((a, p) => a + p.cents, 0)
      for (const part of [...parts].sort((a, b) => b.remainder - a.remainder || a.i - b.i)) {
         if (rest === 0) break
         part.cents++
         rest--
      }
      return { shares: people.map((p, i) => ({ memberId: p.memberId, cents: parts[i]?.cents ?? 0 })) }
   }

   const amounts = people.map((p) => p.cents)
   if (!amounts.every((c): c is number => Number.isInteger(c) && c !== undefined && c >= 0)) return { problem: 'Give each person an amount (0 or more).' }
   const sum = amounts.reduce((a, b) => a + b, 0)
   if (sum !== totalCents) return { problem: `The parts add up to ${formatEuro(sum)}, not ${formatEuro(totalCents)}.` }
   return { shares: people.map((p, i) => ({ memberId: p.memberId, cents: amounts[i] ?? 0 })) }
}

export type BalanceExpense = { payerId: string; amountCents: number; shares: readonly Share[] }
export type BalancePayment = { fromId: string; toId: string; amountCents: number }

/**
 * What each person gets back (positive) or owes (negative): an expense credits its payer with the
 * amount and charges everyone their share; a payment credits who paid and charges who received it.
 * People who end at exactly 0 are left out. The values always sum to 0.
 */
export function balances(expenses: readonly BalanceExpense[], payments: readonly BalancePayment[]): Map<string, number> {
   const net = new Map<string, number>()
   const add = (id: string, cents: number) => net.set(id, (net.get(id) ?? 0) + cents)
   for (const e of expenses) {
      add(e.payerId, e.amountCents)
      for (const s of e.shares) add(s.memberId, -s.cents)
   }
   for (const p of payments) {
      add(p.fromId, p.amountCents)
      add(p.toId, -p.amountCents)
   }
   for (const [id, cents] of net) if (cents === 0) net.delete(id)
   return net
}

export type Transfer = { fromId: string; toId: string; cents: number }

/**
 * Transfers that settle everyone: the largest debt pays the largest credit, repeatedly. At most one
 * transfer fewer than the people with a balance (the true minimum is NP-hard; this is the usual
 * approach). Ties go by id so the suggestion doesn't change between page loads.
 */
export function settleUp(net: ReadonlyMap<string, number>): Transfer[] {
   const byAmount = (a: { id: string; cents: number }, b: { id: string; cents: number }) => b.cents - a.cents || a.id.localeCompare(b.id)
   const creditors = [...net].filter(([, c]) => c > 0).map(([id, cents]) => ({ id, cents }))
   const debtors = [...net].filter(([, c]) => c < 0).map(([id, cents]) => ({ id, cents: -cents }))
   const transfers: Transfer[] = []
   while (creditors.length && debtors.length) {
      creditors.sort(byAmount)
      debtors.sort(byAmount)
      const creditor = creditors[0]
      const debtor = debtors[0]
      if (!creditor || !debtor) break
      const cents = Math.min(creditor.cents, debtor.cents)
      transfers.push({ fromId: debtor.id, toId: creditor.id, cents })
      creditor.cents -= cents
      debtor.cents -= cents
      if (creditor.cents === 0) creditors.shift()
      if (debtor.cents === 0) debtors.shift()
   }
   return transfers
}

export type StatsExpense = { date: string; category: MoneyCategory; amountCents: number; shares: readonly Share[] }
export type CategoryTotal = { category: MoneyCategory; totalCents: number; mineCents: number }
export type MonthStats = { month: string; totalCents: number; mineCents: number; categories: CategoryTotal[] }

/** Months `from`–`to` (`YYYY-MM`, inclusive), oldest first. */
export function monthRange(from: string, to: string): string[] {
   const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1
   const months: string[] = []
   for (let i = index(from); i <= index(to); i++) months.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`)
   return months
}

/**
 * Spending per month (user decision: the household's total and my share, per month and
 * category). Every month of the range is listed, empty ones with 0; categories within a month
 * largest first, without empty ones. Payments aren't spending and aren't passed in.
 */
export function moneyStats(expenses: readonly StatsExpense[], meId: string, months: readonly string[]): MonthStats[] {
   const byMonth = new Map(months.map((month) => [month, { month, totalCents: 0, mineCents: 0, categories: new Map<MoneyCategory, CategoryTotal>() }]))
   for (const e of expenses) {
      const bucket = byMonth.get(e.date.slice(0, 7))
      if (!bucket) continue
      const mine = e.shares.filter((s) => s.memberId === meId).reduce((sum, s) => sum + s.cents, 0)
      bucket.totalCents += e.amountCents
      bucket.mineCents += mine
      const category = bucket.categories.get(e.category) ?? { category: e.category, totalCents: 0, mineCents: 0 }
      category.totalCents += e.amountCents
      category.mineCents += mine
      bucket.categories.set(e.category, category)
   }
   return [...byMonth.values()].map((b) => ({
      month: b.month,
      totalCents: b.totalCents,
      mineCents: b.mineCents,
      categories: [...b.categories.values()].sort((x, y) => y.totalCents - x.totalCents || MONEY_CATEGORIES.indexOf(x.category) - MONEY_CATEGORIES.indexOf(y.category)),
   }))
}
