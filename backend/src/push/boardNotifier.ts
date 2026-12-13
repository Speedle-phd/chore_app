import type { Types } from 'mongoose'
import { boardMessage } from '../domain/notify'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { User } from '../models/userModel'
import { notifyAccounts } from './notifyMembers'
import type { PushService } from './pushService'

/** A board notice that arrives later than this is no longer news. App choice. */
const TTL_SECONDS = 24 * 60 * 60

/**
 * New notes and polls on the pinboard (user decision 2026-12-13), at once to everyone else in the
 * household. Votes, closing and results don't notify. Not awaited, so a slow push service never
 * delays posting.
 */
export function createBoardNotifier(deps: { push: PushService; log: (message: string, extra?: object) => void }) {
   async function send(me: MembershipType, post: { _id: Types.ObjectId; kind: 'note' | 'poll'; text: string }) {
      if (!me.userId) return // only accounts post (profiles have no login)
      const [household, author, recipients] = await Promise.all([
         Household.findById(me.householdId).select('name').lean(),
         User.findById(me.userId).select('fname').lean(),
         Membership.find({ householdId: me.householdId, userId: { $type: 'objectId', $ne: me.userId } }).select('userId').lean(),
      ])
      if (!household) return
      await notifyAccounts(deps.push, {
         userIds: recipients.flatMap((m) => (m.userId ? [m.userId] : [])),
         kind: 'board',
         householdName: household.name,
         message: (householdName) => ({
            ...boardMessage({ from: author?.fname ?? 'Someone', kind: post.kind, text: post.text, householdName }),
            url: `/board?household=${me.householdId.toString()}`,
            tag: `post-${post._id.toString()}`,
         }),
         ttlSeconds: TTL_SECONDS,
      })
   }

   return {
      /** `me` just put this note or poll on the board. */
      posted(me: MembershipType, post: { _id: Types.ObjectId; kind: 'note' | 'poll'; text: string }) {
         if (!deps.push.configured) return
         send(me, post).catch((error: unknown) => deps.log('board notification failed', { postId: post._id.toString(), error: String(error) }))
      },
   }
}

export type BoardNotifier = ReturnType<typeof createBoardNotifier>
