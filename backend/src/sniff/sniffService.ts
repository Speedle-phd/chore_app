import { Types } from 'mongoose'
import { cooldownLeft, SNIFF_COOLDOWN_MS, SNIFF_TTL_SECONDS, sniffMessage, sniffStatus, sniffTopic, type SniffStatus } from '../domain/sniff'
import { ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError } from '../errors'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { PushSubscription } from '../models/pushSubscriptionModel'
import { User } from '../models/userModel'
import { PushNotConfiguredError, type DeliveryResult, type PushService } from '../push/pushService'

/** Why someone can't be sniffed, as the sender reads it (the tab shows short labels instead). */
const REFUSALS: Record<Exclude<SniffStatus, 'ready'>, (name: string) => string> = {
   'no-account': (name) => `${name} is a profile without an account, so there's no device to sniff.`,
   muted: (name) => `${name}'s notifications are off.`,
   'no-devices': (name) => `${name} hasn't turned on notifications on any device.`,
}

/**
 * Board → Anschnuffeln. The cooldown lives in memory: one backend process (see HANDOFF), and
 * losing it on a restart only allows one early sniff.
 */
export function createSniffService(push: PushService) {
   const lastSniff = new Map<string, number>()
   /**
    * Per pair of people, not memberships: two people sharing several households still get one
    * sniff per cooldown. Profiles (no account) can't be sniffed; their membership id stands in.
    */
   type Person = { _id: Types.ObjectId; userId?: Types.ObjectId | null }
   const pairKey = (from: Person, to: Person) => `${(from.userId ?? from._id).toString()}|${(to.userId ?? to._id).toString()}`

   async function requireSwitchedOn(me: MembershipType) {
      const household = await Household.findById(me.householdId).select('name motivation').lean()
      if (!household) throw new NotFoundError('Household not found')
      if (household.motivation?.sniff === false) throw new ForbiddenError('Anschnuffeln is switched off in this household.', 'SNIFF_OFF')
      return household
   }

   /** Every member with whether they can be sniffed, and how many devices they turned on. */
   async function people(householdId: Types.ObjectId) {
      const memberships = await Membership.find({ householdId }).sort({ createdAt: 1 }).lean()
      const userIds = memberships.flatMap((m) => (m.userId ? [m.userId] : []))
      const [users, devices] = await Promise.all([
         User.find({ _id: { $in: userIds } }).select('fname notifications').lean(),
         PushSubscription.aggregate<{ _id: Types.ObjectId; count: number }>([{ $match: { userId: { $in: userIds } } }, { $group: { _id: '$userId', count: { $sum: 1 } } }]),
      ])
      const userOf = new Map(users.map((u) => [u._id.toString(), u]))
      const devicesOf = new Map(devices.map((d) => [d._id.toString(), d.count]))
      return memberships.map((m) => {
         const user = m.userId ? userOf.get(m.userId.toString()) : undefined
         return {
            membership: m,
            name: user?.fname ?? m.profile?.fname ?? 'Someone',
            status: sniffStatus({
               hasAccount: Boolean(user),
               muted: user?.notifications?.sniff === false,
               devices: m.userId ? (devicesOf.get(m.userId.toString()) ?? 0) : 0,
            }),
         }
      })
   }

   return {
      async targets(me: MembershipType, now: Date) {
         await requireSwitchedOn(me)
         const list = await people(me.householdId)
         return {
            configured: push.configured,
            members: list.map((p) => ({
               memberId: p.membership._id.toString(),
               status: p.status,
               cooldownSeconds: cooldownLeft(lastSniff.get(pairKey(me, p.membership)), now.getTime()),
            })),
         }
      },

      async sniff(me: MembershipType, memberId: string, now: Date): Promise<DeliveryResult> {
         const household = await requireSwitchedOn(me)
         if (!push.configured) throw new PushNotConfiguredError()
         const list = await people(me.householdId)
         const target = Types.ObjectId.isValid(memberId) ? list.find((p) => p.membership._id.equals(memberId)) : undefined
         if (!target?.membership.userId) {
            if (target) throw new ConflictError(REFUSALS['no-account'](target.name))
            throw new NotFoundError('Member not found')
         }
         if (target.status !== 'ready') throw new ConflictError(REFUSALS[target.status](target.name))
         const key = pairKey(me, target.membership)
         const previous = lastSniff.get(key)
         const wait = cooldownLeft(previous, now.getTime())
         if (wait > 0) throw new TooManyRequestsError(`You can sniff ${target.name} again in ${wait} s.`, wait)
         // Taken before the first await, so requests arriving at the same time see it; given back
         // when nothing reached a device.
         lastSniff.set(key, now.getTime())
         const giveBack = () => {
            if (lastSniff.get(key) !== now.getTime()) return
            if (previous === undefined) lastSniff.delete(key)
            else lastSniff.set(key, previous)
         }

         let result: DeliveryResult
         try {
            const sender = list.find((p) => p.membership._id.equals(me._id))
            const theirHouseholds = await Membership.countDocuments({ userId: target.membership.userId })
            const text = sniffMessage({ from: sender?.name ?? 'Someone', householdName: theirHouseholds > 1 ? household.name : null })
            result = await push.deliver(
               [target.membership.userId],
               {
                  ...text,
                  url: `/board?tab=sniff&household=${me.householdId.toString()}&from=${me._id.toString()}`,
                  tag: sniffTopic(me._id.toString()),
               },
               { ttlSeconds: SNIFF_TTL_SECONDS, topic: sniffTopic(me._id.toString()) },
            )
         } catch (error) {
            giveBack()
            throw error
         }
         if (result.sent === 0) giveBack()
         // Forget pairs whose cooldown is over, so the map stays small.
         if (lastSniff.size > 1000) for (const [k, at] of lastSniff) if (at + SNIFF_COOLDOWN_MS <= now.getTime()) lastSniff.delete(k)
         return result
      },
   }
}

export type SniffService = ReturnType<typeof createSniffService>
