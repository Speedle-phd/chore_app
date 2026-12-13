import type { Types } from 'mongoose'
import type { MoneyCategory } from '../domain/money'
import { moneyMessage } from '../domain/notify'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { User } from '../models/userModel'
import { notifyAccounts } from './notifyMembers'
import type { PushService } from './pushService'

/** A new expense is still worth knowing about a few days later. App choice. */
const TTL_SECONDS = 3 * 24 * 60 * 60

export type NewExpense = {
   _id: Types.ObjectId
   payerId: Types.ObjectId
   title: string
   amountCents: number
   category: MoneyCategory
   shares: { memberId: Types.ObjectId; cents: number }[]
}

/**
 * A new expense (user decision 2026-12-13) goes to everyone with a part in it and to the payer,
 * except whoever entered it; each with their own share. Edits and payments don't notify. Not
 * awaited, so a slow push service never delays saving.
 */
export function createMoneyNotifier(deps: { push: PushService; log: (message: string, extra?: object) => void }) {
   async function send(me: MembershipType, expense: NewExpense) {
      const shareOf = new Map(expense.shares.map((s) => [s.memberId.toString(), s.cents]))
      const involved = [...new Set([expense.payerId.toString(), ...expense.shares.filter((s) => s.cents > 0).map((s) => s.memberId.toString())])]
         .filter((id) => id !== me._id.toString())
      if (!involved.length) return
      const [household, author, members] = await Promise.all([
         Household.findById(me.householdId).select('name').lean(),
         me.userId ? User.findById(me.userId).select('fname').lean() : null,
         Membership.find({ _id: { $in: involved }, householdId: me.householdId, userId: { $type: 'objectId' } }).select('userId').lean(),
      ])
      if (!household) return
      // One delivery per person: the share in the text is theirs.
      const results = await Promise.allSettled(
         members.flatMap((member) =>
            member.userId
               ? [
                    notifyAccounts(deps.push, {
                       userIds: [member.userId],
                       kind: 'money',
                       householdName: household.name,
                       message: (householdName) => ({
                          ...moneyMessage({
                             from: author?.fname ?? 'Someone',
                             category: expense.category,
                             amountCents: expense.amountCents,
                             shareCents: shareOf.get(member._id.toString()) ?? 0,
                             title: expense.title,
                             householdName,
                          }),
                          url: `/money?household=${me.householdId.toString()}`,
                          tag: `expense-${expense._id.toString()}`,
                       }),
                       ttlSeconds: TTL_SECONDS,
                    }),
                 ]
               : [],
         ),
      )
      for (const result of results) {
         if (result.status === 'rejected') deps.log('money notification failed', { expenseId: expense._id.toString(), error: String(result.reason) })
      }
   }

   return {
      /** `me` just entered this expense. */
      added(me: MembershipType, expense: NewExpense) {
         if (!deps.push.configured) return
         send(me, expense).catch((error: unknown) => deps.log('money notification failed', { expenseId: expense._id.toString(), error: String(error) }))
      },
   }
}

export type MoneyNotifier = ReturnType<typeof createMoneyNotifier>
