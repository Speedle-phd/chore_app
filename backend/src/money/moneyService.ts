import { isValidObjectId, Types } from 'mongoose'
import { balances, monthRange, moneyStats, settleUp, splitCents, type MoneyCategory } from '../domain/money'
import path from 'node:path'
import { deleteImage, RECEIPT_IMAGES, saveImage } from '../media/images'
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors'
import { canDeleteShared, canManage } from '../households/permissions'
import { Membership, type MembershipType } from '../models/membershipModel'
import { FALLBACK_TIME_ZONE } from '../domain/digest'
import { firstOnOrAfter, localDate } from '../domain/moneyRecurring'
import { Expense, MoneyPayment, RecurringExpense, type RecurringExpenseType } from '../models/moneyModels'
import { User } from '../models/userModel'
import type { MoneyNotifier } from '../push/moneyNotifier'
import { realtime } from '../socket/realtime'
import type { ExpenseInput, PaymentInput, RecurringInput } from './moneySchemas'
import { expenseView, paymentView, recurringView } from './moneyViews'
import { addDueExpenses } from './recurringJob'

/** Most entries of each kind returned for one range of months. App choice. */
const MAX_ENTRIES = 1000

/**
 * Household money (plan docs/plans/household-money.md). Accounts only: profiles have no login and
 * can't be picked. Entries are edited or deleted by who entered them, or admins and owners.
 */
export function createMoneyService(deps: { receiptDir: string; added?: MoneyNotifier['added'] }) {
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
   async function expenseFields(me: MembershipType, input: Omit<ExpenseInput, 'date'>, existing?: { payerId: Types.ObjectId; split: { people: { memberId: Types.ObjectId }[] } }) {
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

   async function findRecurring(me: MembershipType, id: string) {
      const recurring = isValidObjectId(id) ? await RecurringExpense.findOne({ _id: id, householdId: me.householdId }) : null
      if (!recurring) throw new NotFoundError('Recurring expense not found')
      return recurring
   }

   /** Due dates are reckoned in the time zone of who set it up (the same as their reminders). */
   async function timeZoneOf(me: MembershipType) {
      const user = me.userId ? await User.findById(me.userId).select('timezone').lean() : null
      return user?.timezone ?? FALLBACK_TIME_ZONE
   }

   /** Where the schedule stands from today on: missed dates before today are never added. */
   function nextFrom(input: RecurringInput, timezone: string, now: Date) {
      const next = firstOnOrAfter({ ...input.schedule }, localDate(now, timezone))
      return { nextIndex: next?.index ?? null, nextDue: next?.date ?? null }
   }

   /** Sets the receipt file if it's still the one read, then deletes the replaced file (or the new one if it lost a race). */
   async function swapReceipt(me: MembershipType, expense: { _id: Types.ObjectId; receiptFile?: string | null }, file: string | null) {
      const old = expense.receiptFile ?? null
      const updated = await Expense.findOneAndUpdate({ _id: expense._id, householdId: me.householdId, receiptFile: old }, { $set: { receiptFile: file } }, { new: true })
      if (!updated) {
         await deleteImage(file, deps.receiptDir, RECEIPT_IMAGES)
         throw new ConflictError('The expense changed meanwhile. Reload and try again.')
      }
      await deleteImage(old, deps.receiptDir, RECEIPT_IMAGES)
      changed(me)
      return expenseView(updated)
   }

   /**
    * After saving a recurring expense: add what's due today, unless someone in it left while it was
    * being saved (leaving ends such entries, but may have run just before the save). Either the
    * leave happened before this check, or its own ending runs after the save.
    */
   async function startRecurring(me: MembershipType, recurring: RecurringExpenseType, now: Date) {
      const ids = [...new Set([recurring.payerId, ...recurring.split.people.map((p) => p.memberId)].map(String))]
      const current = await Membership.countDocuments({ _id: { $in: ids }, householdId: me.householdId, userId: { $type: 'objectId' } })
      if (current < ids.length) {
         await RecurringExpense.updateOne({ _id: recurring._id }, { $set: { nextIndex: null, nextDue: null } })
         recurring.set({ nextIndex: null, nextDue: null })
         return
      }
      const { nextIndex, nextDue } = await addDueExpenses(recurring, now)
      recurring.set({ nextIndex, nextDue })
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

      /** Per month of `from`–`to`: the household's spending and my share, also per category. */
      async stats(me: MembershipType, range: { from: string; to: string }) {
         const expenses = await Expense.find({ householdId: me.householdId, date: { $gte: `${range.from}-01`, $lte: `${range.to}-31` } })
            .select('date category amountCents shares')
            .lean()
         const months = moneyStats(
            expenses.map((e) => ({ date: e.date, category: e.category as MoneyCategory, amountCents: e.amountCents, shares: e.shares.map((s) => ({ memberId: s.memberId.toString(), cents: s.cents })) })),
            me._id.toString(),
            monthRange(range.from, range.to),
         )
         return { months }
      },

      async createExpense(me: MembershipType, input: ExpenseInput) {
         const expense = await Expense.create({ householdId: me.householdId, createdBy: me._id, date: input.date, ...(await expenseFields(me, input)) })
         changed(me)
         deps.added?.(me, { _id: expense._id, payerId: expense.payerId, title: expense.title, amountCents: expense.amountCents, category: input.category, shares: expense.shares })
         return expenseView(expense)
      },

      async updateExpense(me: MembershipType, id: string, input: ExpenseInput, now: Date) {
         const expense = await findExpense(me, id)
         assertCanChange(me, expense)
         expense.set({ ...(await expenseFields(me, input, expense)), date: input.date, editedAt: now })
         await expense.save()
         changed(me)
         return expenseView(expense)
      },

      async removeExpense(me: MembershipType, id: string) {
         const expense = await findExpense(me, id)
         assertCanChange(me, expense)
         // The photo of what was actually deleted (a new one may have been added meanwhile).
         const deleted = await Expense.findOneAndDelete({ _id: expense._id, householdId: me.householdId })
         await deleteImage(deleted?.receiptFile, deps.receiptDir, RECEIPT_IMAGES)
         changed(me)
      },

      /** Adds or replaces the receipt photo (who entered it, or admins and owners). */
      async setReceipt(me: MembershipType, id: string, image: Buffer) {
         const expense = await findExpense(me, id)
         assertCanChange(me, expense)
         const file = await saveImage(image, deps.receiptDir, RECEIPT_IMAGES).catch(() => {
            throw new BadRequestError('That file couldn’t be read as a photo.')
         })
         return swapReceipt(me, expense, file)
      },

      async removeReceipt(me: MembershipType, id: string) {
         const expense = await findExpense(me, id)
         assertCanChange(me, expense)
         return swapReceipt(me, expense, null)
      },

      /** The photo's path on disk, for everyone in the household. */
      async receiptPath(me: MembershipType, id: string) {
         const expense = await findExpense(me, id)
         if (!expense.receiptFile) throw new NotFoundError('No receipt')
         return path.resolve(deps.receiptDir, path.basename(expense.receiptFile))
      },

      /** Recurring expenses, soonest due first; ended ones last. */
      async listRecurring(me: MembershipType) {
         const entries = await RecurringExpense.find({ householdId: me.householdId }).sort({ createdAt: 1 }).lean()
         const views = entries.map(recurringView)
         return { recurring: views.sort((a, b) => (a.nextDue ?? '9999').localeCompare(b.nextDue ?? '9999') || a.title.localeCompare(b.title)) }
      },

      /** Sets up a recurring expense; one due today is added right away. */
      async createRecurring(me: MembershipType, input: RecurringInput, now: Date) {
         const timezone = await timeZoneOf(me)
         const recurring = await RecurringExpense.create({
            householdId: me.householdId,
            createdBy: me._id,
            ...(await expenseFields(me, input)),
            schedule: input.schedule,
            timezone,
            ...nextFrom(input, timezone, now),
         })
         await startRecurring(me, recurring, now)
         changed(me)
         return recurringView(recurring)
      },

      /** Changes apply from today on; expenses already added stay as they are. */
      async updateRecurring(me: MembershipType, id: string, input: RecurringInput, now: Date) {
         const recurring = await findRecurring(me, id)
         assertCanChange(me, recurring)
         // Only current accounts, unlike a one-off expense: someone who left mustn't be charged again from now on.
         recurring.set({ ...(await expenseFields(me, input)), schedule: input.schedule, ...nextFrom(input, recurring.timezone, now), editedAt: now })
         // Written even when equal to what was read: the worker may have moved it on meanwhile.
         recurring.markModified('nextIndex')
         recurring.markModified('nextDue')
         await recurring.save()
         await startRecurring(me, recurring, now)
         changed(me)
         return recurringView(recurring)
      },

      /** Stops it; expenses already added stay. */
      async removeRecurring(me: MembershipType, id: string) {
         const recurring = await findRecurring(me, id)
         assertCanChange(me, recurring)
         await recurring.deleteOne()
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
