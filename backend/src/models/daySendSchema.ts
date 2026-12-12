import { Schema, Types } from 'mongoose'

export const DIGEST_STATUSES = ['sending', 'sent', 'failed'] as const

/**
 * Something sent once per person and local date (the reminder e-mail, the morning push). The
 * unique key makes sending idempotent: a worker claims the day (status "sending"), sends, then
 * marks it "sent"; a failure is retried on the next run up to a limit.
 */
export function daySendSchema() {
   const schema = new Schema(
      {
         userId: { type: Types.ObjectId, ref: 'User', required: true },
         /** Local date (`YYYY-MM-DD`) in the person's zone. */
         date: { type: String, required: true },
         status: { type: String, enum: DIGEST_STATUSES, required: true },
         attempts: { type: Number, default: 0 },
         /** A claim expires, so a crashed worker doesn't block the day forever. */
         lockedUntil: { type: Date, default: null },
         /** How many things it listed (0 = nothing due, nothing sent). */
         count: { type: Number, default: 0 },
         sentAt: { type: Date, default: null },
         error: { type: String, default: null },
      },
      { timestamps: true },
   )
   schema.index({ userId: 1, date: 1 }, { unique: true })
   return schema
}
