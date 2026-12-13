import type { Types } from 'mongoose'
import { wants, type NotificationKind } from '../domain/notify'
import { Membership } from '../models/membershipModel'
import { User } from '../models/userModel'
import type { PushMessage } from './pushSender'
import type { DeliveryResult, PushService } from './pushService'

/**
 * Of these accounts, who wants this kind of notification, and who is in several households (their
 * texts name the household).
 */
export async function wantingAccounts(userIds: Types.ObjectId[], kind: NotificationKind) {
   if (!userIds.length) return []
   const users = await User.find({ _id: { $in: userIds } }).select('notifications').lean()
   const wanting = users.filter((u) => wants(u.notifications, kind)).map((u) => u._id)
   if (!wanting.length) return []
   const memberships = await Membership.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { userId: { $in: wanting } } },
      { $group: { _id: '$userId', count: { $sum: 1 } } },
   ])
   const several = new Set(memberships.filter((m) => m.count > 1).map((m) => m._id.toString()))
   return wanting.map((userId) => ({ userId, several: several.has(userId.toString()) }))
}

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
   if (!push.configured) return none
   const wanting = await wantingAccounts(input.userIds, input.kind)
   const groups = [
      { userIds: wanting.filter((a) => a.several).map((a) => a.userId), householdName: input.householdName },
      { userIds: wanting.filter((a) => !a.several).map((a) => a.userId), householdName: null },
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
