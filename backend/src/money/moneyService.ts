import { isValidObjectId, Types } from 'mongoose'
import { balances, settleUp, splitCents } from '../domain/money'
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors'
import { canDeleteShared, canManage } from '../households/permissions'
import { Membership, type MembershipType } from '../models/membershipModel'
import { Expense, MoneyPayment } from '../models/moneyModels'
import type { MoneyNotifier } from '../push/moneyNotifier'
import { realtime } from '../socket/realtime'
import type { ExpenseInput, PaymentInput } from './moneySchemas'
import { expenseView, paymentView } from './moneyViews'

/** Most entries of each kind returned for one range of months. App choice. */
const MAX_ENTRIES = 1000

/**
 * Household money (plan docs/plans/household-money.md). Accounts only: profiles have no login and
 * can't be picked. Entries are edited or deleted by who entered them, or admins and owners.
 */
export function createMoneyService(deps: { added?: MoneyNotifier['added'] } = {}) {
   const changed = (me: MembershipType) => realtime.householdChanged(me.householdId, 'money')
   const ids = (values: Iterable<string>) => [...values]

   /** Current accounts of the household (membership ids). */
   async function accountIds(me: MembershipType) {
      const members = await Membership.find({ householdId: me.householdId, userId: { $type: 'objectId' } }).select('_id').lean()
      return new Set(members.map((m) => m._id.toString()))
   }

   /** Everyone's balance, over all entries of the household. */
   async function householdBalances(me: MembershipType) {
      const [expenses, payments] = await Promise.all([
         Expense.find({ householdId: me.householdId }).select('payerId amountCents shares').lean(),
         MoneyPayment.find({ householdId: me.householdId }).select('fromId toId amountCents').lean(),
      ])
      return balances(
         expenses.map((e) => ({ payerId: e.payerId.toString(), amountCents: e.amountCents, shares: e.shares.map((s) => ({ memberId: s.memberId.toString(), cents: s.cents })) })),
         payments.map((p) => ({ fromId: p.fromId.toString(), toId: p.toId.toString(), amountCents: p.amountCents })),
      )
   }

   function assertCanChange(me: MembershipType, entry: { createdBy: Types.ObjectId }) {
      if (!canDeleteShared(me.role, entry.createdBy.equals(me._id))) throw new ForbiddenError('Only who entered it or an admin can change it.')
   }

   /** Payer and split: current accounts, or people already on this entry (so an old entry stays editable after someone left). */
   async function expenseFields(me: MembershipType, input: ExpenseInput, existing?: { payerId: Types.ObjectId; split: { people: { memberId: Types.ObjectId }[] } }) {
      const allowed = await accountIds(me)
      if (existing) {
         allowed.add(existing.payerId.toString())
         for (const p of existing.split.people) allowed.add(p.memberId.toString())
      }
      if (!allowed.has(input.payerId)) throw new BadRequestError('Pick who paid from the household.')
      if (input.split.people.some((p) => !allowed.has(p.memberId))) throw new BadRequestError('Split only with people of the household.')
      const result = splitCents(input.amountCents, input.split.mode, input.split.people)
      if ('problem' in result) throw new BadRequestError(result.problem)
      const oid = (id: string) => new Types.ObjectId(id)
      return {
         payerId: oid(input.payerId),
         title: input.title,
         amountCents: input.amountCents,
         category: input.category,
         date: input.date,
         split: {
            mode: input.split.mode,
            people: input.split.people.map((p) => ({
               memberId: oid(p.memberId),
               weight: input.split.mode === 'shares' ? (p.weight ?? null) : null,
               cents: input.split.mode === 'exact' ? (p.cents ?? null) : null,
            })),
         },
         shares: result.shares.map((s) => ({ memberId: oid(s.memberId), cents: s.cents })),
      }
   }

   /** From and to: current accounts, anyone who still has a balance (left with debts), or already on this payment. */
   async function paymentFields(me: MembershipType, input: PaymentInput, existing?: { fromId: Types.ObjectId; toId: Types.ObjectId }) {
      const [allowed, net] = await Promise.all([accountIds(me), householdBalances(me)])
      for (const id of net.keys()) allowed.add(id)
      if (existing) {
         allowed.add(existing.fromId.toString())
         allowed.add(existing.toId.toString())
      }
      if (!allowed.has(input.fromId) || !allowed.has(input.toId)) throw new BadRequestError('Pick two people of the household.')
      return { fromId: new Types.ObjectId(input.fromId), toId: new Types.ObjectId(input.toId), amountCents: input.amountCents, date: input.date, note: input.note }
   }

   async function findExpense(me: MembershipType, id: string) {
      const expense = isValidObjectId(id) ? await Expense.findOne({ _id: id, householdId: me.householdId }) : null
      if (!expense) throw new NotFoundError('Expense not found')
      return expense
   }

   async function findPayment(me: MembershipType, id: string) {
      const payment = isValidObjectId(id) ? await MoneyPayment.findOne({ _id: id, householdId: me.householdId }) : null
      if (!payment) throw new NotFoundError('Payment not found')
      return payment
   }

   return {
      /** Entries of the months `from`–`to` (`YYYY-MM`), plus balances and settle-up suggestions over everything. */
      async overview(me: MembershipType, range: { from: string; to: string }) {
         const dates = { $gte: `${range.from}-01`, $lte: `${range.to}-31` }
         const [people, net, expenses, payments] = await Promise.all([
            accountIds(me),
            householdBalances(me),
            Expense.find({ householdId: me.householdId, date: dates }).sort({ date: -1, createdAt: -1 }).limit(MAX_ENTRIES).lean(),
            MoneyPayment.find({ householdId: me.householdId, date: dates }).sort({ date: -1, createdAt: -1 }).limit(MAX_ENTRIES).lean(),
         ])
         return {
            /** Accounts that can be picked now; ids in entries or balances that aren't here belong to people who left. */
            people: ids(people),
            balances: [...net].map(([memberId, cents]) => ({ memberId, cents })).sort((a, b) => b.cents - a.cents || a.memberId.localeCompare(b.memberId)),
            settleUp: settleUp(net),
            expenses: expenses.map(expenseView),
            payments: payments.map(paymentView),
            /** Admins and owners may change everyone's entries. */
            canChangeAll: canManage(me.role),
         }
      },

      async createExpense(me: MembershipType, input: ExpenseInput) {
         const expense = await Expense.create({ householdId: me.householdId, createdBy: me._id, ...(await expenseFields(me, input)) })
         changed(me)
         deps.added?.(me, { _id: expense._id, payerId: expense.payerId, title: expense.title, amountCents: expense.amountCents, category: input.category, shares: expense.shares })
         return expenseView(expense)
      },

      async updateExpense(me: MembershipType, id: string, input: ExpenseInput, now: Date) {
         const expense = await findExpense(me, id)
         assertCanChange(me, expense)
         expense.set({ ...(await expenseFields(me, input, expense)), editedAt: now })
         await expense.save()
         changed(me)
         return expenseView(expense)
      },

      async removeExpense(me: MembershipType, id: string) {
         const expense = await findExpense(me, id)
         assertCanChange(me, expense)
         await expense.deleteOne()
         changed(me)
      },

      async createPayment(me: MembershipType, input: PaymentInput) {
         const payment = await MoneyPayment.create({ householdId: me.householdId, createdBy: me._id, ...(await paymentFields(me, input)) })
         changed(me)
         return paymentView(payment)
      },

      async updatePayment(me: MembershipType, id: string, input: PaymentInput, now: Date) {
         const payment = await findPayment(me, id)
         assertCanChange(me, payment)
         payment.set({ ...(await paymentFields(me, input, payment)), editedAt: now })
         await payment.save()
         changed(me)
         return paymentView(payment)
      },

      async removePayment(me: MembershipType, id: string) {
         const payment = await findPayment(me, id)
         assertCanChange(me, payment)
         await payment.deleteOne()
         changed(me)
      },
   }
}

export type MoneyService = ReturnType<typeof createMoneyService>
