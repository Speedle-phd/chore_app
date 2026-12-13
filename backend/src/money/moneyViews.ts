import type { Types } from 'mongoose'
import type { MoneyCategory, SplitMode } from '../domain/money'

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

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export function expenseView(e: StoredExpense) {
   return {
      id: e._id.toString(),
      createdBy: e.createdBy.toString(),
      payerId: e.payerId.toString(),
      title: e.title,
      amountCents: e.amountCents,
      category: e.category as MoneyCategory,
      date: e.date,
      split: {
         mode: e.split.mode as SplitMode,
         people: e.split.people.map((p) => ({
            memberId: p.memberId.toString(),
            ...(p.weight != null ? { weight: p.weight } : {}),
            ...(p.cents != null ? { cents: p.cents } : {}),
         })),
      },
      shares: e.shares.map((s) => ({ memberId: s.memberId.toString(), cents: s.cents })),
      createdAt: e.createdAt.toISOString(),
      editedAt: iso(e.editedAt),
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
