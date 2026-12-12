import type { Types } from 'mongoose'
import { wants, type NotificationKind } from '../domain/notify'
import { Membership } from '../models/membershipModel'
import { User } from '../models/userModel'
import type { PushMessage } from './pushSender'
import type { DeliveryResult, PushService } from './pushService'

/**
 * Sends one kind of notification to these accounts, leaving out whoever switched that kind off.
 * People in several households get the household's name in the text (`message(name)`), the
 * others `message(null)`.
 */
export async function notifyAccounts(
   push: PushService,
   input: {
      userIds: Types.ObjectId[]
      kind: NotificationKind
      householdName: string
      message: (householdName: string | null) => PushMessage
      ttlSeconds: number
      topic?: string
   },
): Promise<DeliveryResult> {
   const none = { sent: 0, expired: 0, failed: 0 }
   if (!push.configured || !input.userIds.length) return none
   const users = await User.find({ _id: { $in: input.userIds } }).select('notifications').lean()
   const wanting = users.filter((u) => wants(u.notifications, input.kind)).map((u) => u._id)
   if (!wanting.length) return none
   const memberships = await Membership.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { userId: { $in: wanting } } },
      { $group: { _id: '$userId', count: { $sum: 1 } } },
   ])
   const several = new Set(memberships.filter((m) => m.count > 1).map((m) => m._id.toString()))
   const groups = [
      { userIds: wanting.filter((id) => several.has(id.toString())), householdName: input.householdName },
      { userIds: wanting.filter((id) => !several.has(id.toString())), householdName: null },
   ]
   const total = { ...none }
   for (const group of groups) {
      if (!group.userIds.length) continue
      const result = await push.deliver(group.userIds, input.message(group.householdName), {
         ttlSeconds: input.ttlSeconds,
         ...(input.topic ? { topic: input.topic } : {}),
      })
      total.sent += result.sent
      total.expired += result.expired
      total.failed += result.failed
   }
   return total
}
