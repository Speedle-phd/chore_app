import { mongo } from 'mongoose'
import { dueUpTo, localDate, nextAfter, type Schedule } from '../domain/moneyRecurring'
import { Expense, RecurringExpense, type RecurringExpenseType } from '../models/moneyModels'
import { realtime } from '../socket/realtime'

type Recurring = Pick<
   RecurringExpenseType,
   '_id' | 'householdId' | 'createdBy' | 'payerId' | 'title' | 'amountCents' | 'category' | 'split' | 'shares' | 'schedule' | 'timezone' | 'nextIndex' | 'nextDue'
>

const scheduleOf = (r: Recurring): Schedule => ({ unit: r.schedule.unit, interval: r.schedule.interval, startDate: r.schedule.startDate, endDate: r.schedule.endDate ?? null })

/**
 * Adds the expenses that are due (today in the entry's zone, and missed ones, at most
 * MAX_CATCH_UP at a time), then moves the entry on. Safe to run twice or at the same time: the
 * unique (recurringId, date) index refuses doubles, and the move only happens if the position and
 * the schedule are still the ones read (an edit in between sets its own next date from the new schedule).
 * Recurring expenses don't send push notifications (plan: they would arrive every month).
 * Returns how many it added and the next position this run worked out (a run that lost a race
 * returns its own result, which may differ from what is stored).
 */
export async function addDueExpenses(recurring: Recurring, now: Date): Promise<{ added: number; nextIndex: number | null; nextDue: string | null }> {
   const unchanged = { added: 0, nextIndex: recurring.nextIndex ?? null, nextDue: recurring.nextDue ?? null }
   if (recurring.nextIndex == null || recurring.nextDue == null) return unchanged
   const schedule = scheduleOf(recurring)
   const due = dueUpTo(schedule, recurring.nextIndex, localDate(now, recurring.timezone))
   const last = due.at(-1)
   if (!last) return unchanged
   let added = 0
   for (const occurrence of due) {
      try {
         await Expense.create({
            householdId: recurring.householdId,
            createdBy: recurring.createdBy,
            payerId: recurring.payerId,
            title: recurring.title,
            amountCents: recurring.amountCents,
            category: recurring.category,
            date: occurrence.date,
            split: recurring.split,
            shares: recurring.shares,
            recurringId: recurring._id,
         })
         added++
      } catch (error) {
         if (!(error instanceof mongo.MongoServerError && error.code === 11000)) throw error
      }
   }
   const next = nextAfter(schedule, last.index)
   const moved = { nextIndex: next?.index ?? null, nextDue: next?.date ?? null }
   await RecurringExpense.updateOne(
      {
         _id: recurring._id,
         nextIndex: recurring.nextIndex,
         'schedule.unit': schedule.unit,
         'schedule.interval': schedule.interval,
         'schedule.startDate': schedule.startDate,
         'schedule.endDate': schedule.endDate,
      },
      { $set: moved },
   )
   if (added) realtime.householdChanged(recurring.householdId, 'money')
   return { added, ...moved }
}

export type RecurringRun = { checked: number; added: number; failed: number }

/** One worker run: every entry that may be due somewhere on Earth today. */
export async function runRecurringExpenses({ now, log = () => {} }: { now: Date; log?: (message: string, extra?: object) => void }): Promise<RecurringRun> {
   const run: RecurringRun = { checked: 0, added: 0, failed: 0 }
   // The furthest-ahead zones are about 14 hours ahead of UTC: tomorrow's UTC date covers them.
   const latest = localDate(now, 'Pacific/Kiritimati')
   const entries = await RecurringExpense.find({ nextDue: { $ne: null, $lte: latest } })
   for (const entry of entries) {
      run.checked++
      try {
         run.added += (await addDueExpenses(entry, now)).added
      } catch (error) {
         run.failed++
         log('recurring expense failed', { recurringId: entry._id.toString(), error: String(error) })
      }
   }
   return run
}
