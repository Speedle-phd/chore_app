import { Types } from 'mongoose'
import { StatusCodes } from 'http-status-codes'
import { MAX_PUSH_DEVICES, MAX_PUSH_FAILURES } from '../domain/push'
import { AppError, NotFoundError } from '../errors'
import { Membership } from '../models/membershipModel'
import { PushSubscription, type PushSubscriptionType } from '../models/pushSubscriptionModel'
import { realtime } from '../socket/realtime'
import type { PushMessage, PushResult, SendPush } from './pushSender'

export type SubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } }
export type DeliveryResult = { sent: number; expired: number; failed: number }

const deviceView = (s: PushSubscriptionType) => ({
   id: s._id.toString(),
   /** The owner's own data; the client compares it with its own subscription ("This device"). */
   endpoint: s.endpoint,
   userAgent: s.userAgent,
   createdAt: s.createdAt.toISOString(),
   lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
})

export class PushNotConfiguredError extends AppError {
   constructor() {
      super('Push notifications aren’t set up on this server.', StatusCodes.SERVICE_UNAVAILABLE, 'PUSH_NOT_CONFIGURED')
   }
}

const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000

/** Who can be sniffed changed: refresh the Anschnuffeln tab in each of these people's households. */
async function devicesChanged(userIds: Types.ObjectId[]) {
   const households = await Membership.distinct('householdId', { userId: { $in: userIds } })
   for (const hid of households) realtime.householdChanged(hid, 'sniff')
}

/**
 * Removes an account's devices whose session just ended elsewhere: every device (`allBut: null`),
 * all but the current session's, or those of exactly these sessions. Devices stored before
 * sessions were recorded have none, so they count as "not the current one".
 */
export async function forgetSessionDevices(userId: Types.ObjectId, sessions: { allBut: string | null } | { only: string[] }) {
   const sessionHash = 'only' in sessions ? { $in: sessions.only } : sessions.allBut ? { $ne: sessions.allBut } : null
   const { deletedCount } = await PushSubscription.deleteMany(sessionHash ? { userId, sessionHash } : { userId })
   if (deletedCount) await devicesChanged([userId])
}

/**
 * Devices that receive push for an account, and sending to them. `sendPush` is null when the
 * server has no VAPID keys: everything still answers, sending says push isn't set up.
 */
export function createPushService(deps: { sendPush: SendPush | null; publicKey: string | null }) {
   return {
      configured: deps.sendPush !== null,

      key: () => ({ publicKey: deps.publicKey }),

      async list(userId: Types.ObjectId) {
         const subscriptions = await PushSubscription.find({ userId }).sort({ createdAt: 1 })
         return subscriptions.map(deviceView)
      },

      /**
       * This device, tied to the session that turned it on. A browser that subscribed under another
       * account (shared computer) now belongs to whoever subscribed last: one endpoint, one owner.
       * Beyond MAX_PUSH_DEVICES the account's least recently active other devices go.
       */
      async subscribe(userId: Types.ObjectId, sessionHash: string, input: SubscriptionInput, userAgent: string) {
         if (!deps.sendPush) throw new PushNotConfiguredError()
         const previous = await PushSubscription.findOne({ endpoint: input.endpoint }).select('userId').lean()
         const upsert = () =>
            PushSubscription.findOneAndUpdate(
               { endpoint: input.endpoint },
               { $set: { userId, sessionHash, keys: input.keys, userAgent: userAgent.slice(0, 500), failures: 0 } },
               { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
            )
         // Two first subscriptions of one endpoint at once: the loser's insert hits the unique index, its retry updates.
         const saved = await upsert().catch((error: unknown) => {
            if (isDuplicateKey(error)) return upsert()
            throw error
         })
         const extra = await PushSubscription.find({ userId, _id: { $ne: saved._id } })
            .sort({ updatedAt: -1 })
            .skip(MAX_PUSH_DEVICES - 1)
            .select('_id')
            .lean()
         if (extra.length) await PushSubscription.deleteMany({ _id: { $in: extra.map((s) => s._id) } })
         await devicesChanged(previous && !previous.userId.equals(userId) ? [userId, previous.userId] : [userId])
         return deviceView(saved)
      },

      async remove(userId: Types.ObjectId, id: string) {
         const { deletedCount } = Types.ObjectId.isValid(id) ? await PushSubscription.deleteOne({ _id: id, userId }) : { deletedCount: 0 }
         if (!deletedCount) throw new NotFoundError('Device not found')
         await devicesChanged([userId])
      },

      /**
       * Sends to every device of these accounts. Gone subscriptions are deleted; a device the push
       * service keeps refusing is dropped after MAX_PUSH_FAILURES attempts in a row. "Unavailable"
       * (network, timeout, 429, 5xx) changes nothing: an outage must not cost people their devices.
       */
      async deliver(userIds: Types.ObjectId[], message: PushMessage, options: { ttlSeconds: number; topic?: string }): Promise<DeliveryResult> {
         const send = deps.sendPush
         if (!send) throw new PushNotConfiguredError()
         const subscriptions = await PushSubscription.find({ userId: { $in: userIds } })
         const results = await Promise.all(
            subscriptions.map(async (s): Promise<PushResult> => {
               const result = await send({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, message, options)
               if (result === 'sent') await PushSubscription.updateOne({ _id: s._id }, { $set: { lastSuccessAt: new Date(), failures: 0 } })
               else if (result === 'gone' || (result === 'failed' && s.failures + 1 >= MAX_PUSH_FAILURES)) await PushSubscription.deleteOne({ _id: s._id })
               else if (result === 'failed') await PushSubscription.updateOne({ _id: s._id }, { $inc: { failures: 1 } })
               return result
            }),
         )
         const count = (r: PushResult) => results.filter((x) => x === r).length
         const removed = subscriptions.filter((s, i) => results[i] === 'gone' || (results[i] === 'failed' && s.failures + 1 >= MAX_PUSH_FAILURES))
         if (removed.length) await devicesChanged([...new Map(removed.map((s) => [s.userId.toString(), s.userId])).values()])
         return { sent: count('sent'), expired: count('gone'), failed: count('failed') + count('unavailable') }
      },
   }
}

export type PushService = ReturnType<typeof createPushService>
