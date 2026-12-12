import type { Types } from 'mongoose'
import { Temporal } from 'temporal-polyfill'
import { createCalendarService } from '../calendar/calendarService'
import type { CalendarInstance } from '../calendar/calendarViews'
import { isSettled } from '../domain/chores'
import { digestDate, FALLBACK_TIME_ZONE } from '../domain/digest'
import { dailyMessage, wants, type DailyReminder } from '../domain/notify'
import { Membership } from '../models/membershipModel'
import { PushSubscription } from '../models/pushSubscriptionModel'
import { DailyPush } from '../models/reminderDigestModel'
import { User } from '../models/userModel'
import { claimDay } from '../reminders/digestJob'
import { createReminderService } from '../reminders/reminderService'
import type { PushService } from './pushService'

/** The morning push is about today; later than this it's stale. App choice. */
const TTL_SECONDS = 8 * 60 * 60

export type DailyPushRun = { checked: number; sent: number; empty: number; failed: number; skipped: number }

/** Open for me: assigned to me or to nobody in particular, and my part not done yet. */
const openForMe = (instance: CalendarInstance, memberId: string) =>
   instance.chore !== null &&
   !instance.archived &&
   !isSettled(instance.chore.state) &&
   (instance.memberIds.length === 0 || instance.memberIds.includes(memberId)) &&
   !instance.chore.completions.some((c) => c.memberId === memberId)

/**
 * The morning push (PWA phase 6), one run of the worker: for everyone with a device whose local
 * time is past 08:00, "2 chores today, 1 overdue" plus today's reminders, in all their
 * households, once per day. Nothing due = nothing sent.
 */
export async function runDailyPushes({ now, push, log = () => {} }: { now: Date; push: PushService; log?: (message: string, extra?: object) => void }): Promise<DailyPushRun> {
   const run: DailyPushRun = { checked: 0, sent: 0, empty: 0, failed: 0, skipped: 0 }
   if (!push.configured) return run
   const calendar = createCalendarService()
   const reminders = createReminderService(calendar)
   const userIds = await PushSubscription.distinct('userId')
   const users = await User.find({ _id: { $in: userIds } }).select('timezone notifications').lean()
   const instant = Temporal.Instant.fromEpochMilliseconds(now.getTime())

   for (const user of users) {
      run.checked++
      const timeZone = user.timezone ?? FALLBACK_TIME_ZONE
      const date = digestDate(instant, timeZone)
      if (!date || !wants(user.notifications, 'daily')) {
         run.skipped++
         continue
      }
      // One person's trouble (even claiming their day) must not cost everyone else their push.
      const claimed = await claimDay(DailyPush, user._id, date, now).catch((error: unknown) => {
         log('morning push: claiming the day failed', { userId: user._id.toString(), date, error: String(error) })
         return null
      })
      if (claimed === null) {
         run.failed++
         continue
      }
      if (!claimed) {
         run.skipped++
         continue
      }
      try {
         const today: string[] = []
         const overdue: string[] = []
         const due: DailyReminder[] = []
         let first: { householdId: Types.ObjectId; page: 'chores' | 'calendar' } | null = null
         for (const membership of await Membership.find({ userId: user._id }).sort({ createdAt: 1 })) {
            const id = membership._id.toString()
            const agenda = await calendar.agenda(membership, timeZone, now)
            const late = agenda.overdue.filter((i) => openForMe(i, id)).map((i) => i.title)
            const dueToday = agenda.today.filter((i) => openForMe(i, id)).map((i) => i.title)
            const upcoming = (await reminders.upcoming(membership, timeZone, now, 1)).map((r) => ({ title: r.title, leadDays: r.leadDays, age: r.age }))
            overdue.push(...late)
            today.push(...dueToday)
            due.push(...upcoming)
            if (late.length || dueToday.length) first ??= { householdId: membership.householdId, page: 'chores' }
            else if (upcoming.length && !first) first = { householdId: membership.householdId, page: 'calendar' }
         }
         const message = dailyMessage({ today, overdue, reminders: due })
         if (!message || !first) {
            await DailyPush.updateOne({ userId: user._id, date }, { $set: { status: 'sent', count: 0, lockedUntil: null } })
            run.empty++
            continue
         }
         const result = await push.deliver(
            [user._id],
            { ...message, url: `/${first.page}?household=${first.householdId.toString()}`, tag: 'daily' },
            { ttlSeconds: TTL_SECONDS, topic: 'daily' },
         )
         // Nothing arrived because the push service failed (not because the devices are gone):
         // a failed day, tried again on the next run (up to the day's attempt limit).
         if (!result.sent && result.failed) throw new Error(`No device reached (${result.failed} failed)`)
         await DailyPush.updateOne(
            { userId: user._id, date },
            { $set: { status: 'sent', count: today.length + overdue.length + due.length, sentAt: now, lockedUntil: null, error: null } },
         )
         if (result.sent) run.sent++
         else run.empty++
      } catch (error) {
         const message = error instanceof Error ? error.message : String(error)
         log('morning push failed', { userId: user._id.toString(), date, error: message })
         run.failed++
         // If even this fails, the claim's lock runs out and a later run takes the day over.
         await DailyPush.updateOne({ userId: user._id, date }, { $set: { status: 'failed', lockedUntil: null, error: message } }).catch((e: unknown) =>
            log('morning push: recording the failure failed', { userId: user._id.toString(), date, error: String(e) }),
         )
      }
   }
   return run
}
