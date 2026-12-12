import { model } from 'mongoose'
import type { HydratedDocument, InferSchemaType } from 'mongoose'
import { daySendSchema } from './daySendSchema'

export { DIGEST_STATUSES } from './daySendSchema'

/** One daily reminder e-mail per person and local date (see `daySendSchema`). */
const reminderDigestSchema = daySendSchema()

export type ReminderDigestType = HydratedDocument<InferSchemaType<typeof reminderDigestSchema>>
export const ReminderDigest = model('ReminderDigest', reminderDigestSchema)

/** One morning push per person and local date (PWA phase 6), claimed like the e-mail. */
export const DailyPush = model('DailyPush', daySendSchema())
