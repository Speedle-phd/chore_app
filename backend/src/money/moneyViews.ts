import type { Types } from 'mongoose'
import type { MoneyCategory, SplitMode } from '../domain/money'
import type { RepeatUnit } from '../domain/moneyRecurring'

type Id = Types.ObjectId

type StoredExpense = {
   _id: Id
   createdBy: Id
   payerId: Id
   title: string
   amountCents: number
   category: string
   date: string
   split: { mode: string; people: { memberId: Id; weight?: number | null; cents?: number | null }[] }
   shares: { memberId: Id; cents: number }[]
   receiptFile?: string | null
   recurringId?: Id | null
   householdId: Id
   createdAt: Date
   editedAt?: Date | null
}

type StoredPayment = {
   _id: Id
   createdBy: Id
   fromId: Id
   toId: Id
   amountCents: number
   date: string
   note?: string | null
   createdAt: Date
   editedAt?: Date | null
}

type StoredRecurring = Omit<StoredExpense, 'date' | 'receiptFile' | 'recurringId'> & {
   schedule: { unit: string; interval: number; startDate: string; endDate?: string | null }
   nextDue?: string | null
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

const splitView = (split: StoredExpense['split']) => ({
   mode: split.mode as SplitMode,
   people: split.people.map((p) => ({
      memberId: p.memberId.toString(),
      ...(p.weight != null ? { weight: p.weight } : {}),
      ...(p.cents != null ? { cents: p.cents } : {}),
   })),
})

export function expenseView(e: StoredExpense) {
   return {
      id: e._id.toString(),
      createdBy: e.createdBy.toString(),
      payerId: e.payerId.toString(),
      title: e.title,
      amountCents: e.amountCents,
      category: e.category as MoneyCategory,
      date: e.date,
      split: splitView(e.split),
      shares: e.shares.map((s) => ({ memberId: s.memberId.toString(), cents: s.cents })),
      /** Set when the worker added it from a recurring expense. */
      recurringId: e.recurringId ? e.recurringId.toString() : null,
      /** Where the photo is served (members only); the version changes with each new photo, so caches never show an old one. */
      receiptUrl: e.receiptFile ? `/api/households/${e.householdId.toString()}/money/expenses/${e._id.toString()}/receipt?v=${e.receiptFile.slice(0, 8)}` : null,
      createdAt: e.createdAt.toISOString(),
      editedAt: iso(e.editedAt),
   }
}

export function recurringView(r: StoredRecurring) {
   return {
      id: r._id.toString(),
      createdBy: r.createdBy.toString(),
      payerId: r.payerId.toString(),
      title: r.title,
      amountCents: r.amountCents,
      category: r.category as MoneyCategory,
      split: splitView(r.split),
      shares: r.shares.map((s) => ({ memberId: s.memberId.toString(), cents: s.cents })),
      schedule: { unit: r.schedule.unit as RepeatUnit, interval: r.schedule.interval, startDate: r.schedule.startDate, endDate: r.schedule.endDate ?? null },
      /** The next date it will be added, or null when it has ended. */
      nextDue: r.nextDue ?? null,
      createdAt: r.createdAt.toISOString(),
      editedAt: iso(r.editedAt),
   }
}

export function paymentView(p: StoredPayment) {
   return {
      id: p._id.toString(),
      createdBy: p.createdBy.toString(),
      fromId: p.fromId.toString(),
      toId: p.toId.toString(),
      amountCents: p.amountCents,
      date: p.date,
      note: p.note ?? '',
      createdAt: p.createdAt.toISOString(),
      editedAt: iso(p.editedAt),
   }
}
