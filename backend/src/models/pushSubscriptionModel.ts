import { Schema, model, Types } from 'mongoose'
import type { HydratedDocument, InferSchemaType } from 'mongoose'

/**
 * One device (browser profile) that receives push notifications for an account, in every
 * household. The push service tells us when it's gone (404/410): then it's deleted.
 */
const pushSubscriptionSchema = new Schema(
   {
      userId: { type: Types.ObjectId, ref: 'User', required: true, index: true },
      /** The push service URL for this device; unique, a device subscribing again replaces its entry. */
      endpoint: { type: String, required: true, unique: true },
      keys: {
         type: new Schema({ p256dh: { type: String, required: true }, auth: { type: String, required: true } }, { _id: false }),
         required: true,
      },
      /**
       * The session (hash) that turned it on. Ending that session elsewhere (sign out everywhere,
       * removing a session, password change/reset) removes the device too. null = subscribed before
       * this was stored; such devices go with "sign out everywhere".
       */
      sessionHash: { type: String, default: null, index: true },
      /** Browser user agent when it subscribed; the client turns it into "Edge on Windows". */
      userAgent: { type: String, default: '' },
      lastSuccessAt: { type: Date, default: null },
      /** Failed sends in a row (not counting "gone"); too many removes the subscription. */
      failures: { type: Number, default: 0 },
   },
   { timestamps: true },
)

export type PushSubscriptionType = HydratedDocument<InferSchemaType<typeof pushSubscriptionSchema>>
export const PushSubscription = model('PushSubscription', pushSubscriptionSchema)
