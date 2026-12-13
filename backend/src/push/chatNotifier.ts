import type { Types } from 'mongoose'
import { chatMessage } from '../domain/notify'
import { ChatMessage } from '../models/chatMessageModel'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { PushSubscription } from '../models/pushSubscriptionModel'
import { User } from '../models/userModel'
import { wantingAccounts } from './notifyMembers'
import type { PushService } from './pushService'

/** A chat notice that arrives later than this is no longer news. App choice. */
const TTL_SECONDS = 12 * 60 * 60
/** "(+N more)" counts up to here, like the unread badge. */
const MAX_COUNTED = 100

/**
 * Household chat pushes (user decision 2026-12-13): the first new message starts a bundle per
 * household; `delayMs` later every other member hears about the messages they still haven't read,
 * and nobody about what they read in the app meanwhile. One notification per household on the
 * phone (same tag), replaced by the next. Kept in memory like the shopping bundles (one backend
 * process, see HANDOFF): a restart drops open bundles.
 */
export function createChatNotifier(deps: { push: PushService; delayMs: number; log: (message: string, extra?: object) => void }) {
   const bundles = new Set<string>()

   async function send(householdId: Types.ObjectId, since: Date) {
      const [household, members] = await Promise.all([
         Household.findById(householdId).select('name').lean(),
         Membership.find({ householdId, userId: { $type: 'objectId' } }).select('userId chatReadAt createdAt').lean(),
      ])
      if (!household) return
      const userIds = members.flatMap((m) => (m.userId ? [m.userId] : []))
      const [withDevice, users] = await Promise.all([
         PushSubscription.distinct('userId', { userId: { $in: userIds } }),
         User.find({ _id: { $in: userIds } }).select('fname').lean(),
      ])
      const fnameOf = new Map(users.map((u) => [u._id.toString(), u.fname]))
      const nameOf = new Map(members.map((m) => [m._id.toString(), (m.userId && fnameOf.get(m.userId.toString())) ?? 'Someone']))
      // Settings and household counts once for everyone with a device, not per person.
      const wanting = new Map((await wantingAccounts(withDevice, 'chat')).map((a) => [a.userId.toString(), a.several]))

      // Everyone at the same time: one slow push service or failing query doesn't hold up the others.
      const recipients = members.filter((m) => m.userId && wanting.has(m.userId.toString()))
      const results = await Promise.allSettled(
         recipients.map(async (member) => {
            const readAt = member.chatReadAt ?? member.createdAt
            const unread = { householdId, authorId: { $ne: member._id }, deletedAt: null, createdAt: { $gt: readAt } }
            const fresh = await ChatMessage.find({ ...unread, createdAt: { $gt: readAt, $gte: since } })
               .sort({ createdAt: -1 })
               .select('authorId text')
               .lean()
            const latest = fresh[0]
            if (!latest || !member.userId) return // read in the app meanwhile, or only their own messages
            const count = await ChatMessage.countDocuments(unread, { limit: MAX_COUNTED })
            const authors = [...new Set(fresh.map((m) => nameOf.get(m.authorId.toString()) ?? 'Someone'))]
            const householdName = wanting.get(member.userId.toString()) ? household.name : null
            await deps.push.deliver(
               [member.userId],
               {
                  ...chatMessage({ authors, latest: { from: nameOf.get(latest.authorId.toString()) ?? 'Someone', text: latest.text }, unread: count, householdName }),
                  url: `/board?tab=chat&household=${householdId.toString()}`,
                  tag: `chat-${householdId.toString()}`,
                  // It replaces the household's previous chat notification, which may still be unread: alert again.
                  renotify: true,
               },
               { ttlSeconds: TTL_SECONDS, topic: `chat-${householdId.toString()}` },
            )
         }),
      )
      for (const [i, result] of results.entries()) {
         if (result.status === 'rejected') deps.log('chat notification failed', { membershipId: recipients[i]?._id.toString(), error: String(result.reason) })
      }
   }

   return {
      /** `me` just wrote a message in their household's chat. */
      sent(me: MembershipType, createdAt: Date) {
         if (!deps.push.configured) return
         const key = me.householdId.toString()
         if (bundles.has(key)) return
         bundles.add(key)
         const timer = setTimeout(() => {
            bundles.delete(key)
            send(me.householdId, createdAt).catch((error: unknown) => deps.log('chat notification failed', { householdId: key, error: String(error) }))
         }, deps.delayMs)
         timer.unref()
      },
   }
}

export type ChatNotifier = ReturnType<typeof createChatNotifier>
