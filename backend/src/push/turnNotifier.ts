import { isValidObjectId } from 'mongoose'
import { Temporal } from 'temporal-polyfill'
import { dateOf, type CalendarService } from '../calendar/calendarService'
import { isSettled } from '../domain/chores'
import { newlyOnTurn, TURN_AHEAD_DAYS, TURN_LOOKBACK_DAYS, turnMessage } from '../domain/notify'
import { CalendarItem } from '../models/calendarItemModel'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { PushSubscription } from '../models/pushSubscriptionModel'
import { notifyAccounts } from './notifyMembers'
import type { PushService } from './pushService'

/** A turn announced this late is still useful the same day. App choice. */
const TTL_SECONDS = 12 * 60 * 60

/** Who is on a chore's next open occurrence, and when it is due. */
type Turn = { itemId: string; memberIds: string[]; title: string; due: string; zone: string }

/**
 * "It's your turn: Bathroom" (PWA phase 6). Around a chore write, the people on its next open
 * occurrence are compared before and after; whoever is new on it hears about it, except the
 * person who made the change. Best effort: never fails or delays the write.
 */
export function createTurnNotifier(deps: { calendar: CalendarService; push: PushService; log: (message: string, extra?: object) => void }) {
   async function nextTurn(me: MembershipType, itemId: string, now: Date): Promise<Turn | null> {
      if (!isValidObjectId(itemId)) return null
      const item = await CalendarItem.findOne({ _id: itemId, householdId: me.householdId }).select('kind timezone archivedAt').lean()
      if (!item || item.kind !== 'chore' || item.archivedAt) return null
      const at = Temporal.Instant.fromEpochMilliseconds(now.getTime())
      const instances = await deps.calendar.list(
         me,
         {
            from: at.subtract({ hours: 24 * TURN_LOOKBACK_DAYS }).toString(),
            to: at.add({ hours: 24 * TURN_AHEAD_DAYS }).toString(),
            tz: item.timezone,
            kinds: ['chore'],
            itemIds: [itemId],
         },
         now,
      )
      const next = instances
         .filter((i) => i.chore && !isSettled(i.chore.state) && !i.archived)
         .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0]
      return next ? { itemId, memberIds: next.memberIds, title: next.title, due: dateOf(next, item.timezone), zone: item.timezone } : null
   }

   async function announce(me: MembershipType, before: string[], after: Turn | null, now: Date) {
      if (!after) return
      const newcomers = newlyOnTurn(before, after.memberIds, me._id.toString())
      if (!newcomers.length) return
      const [people, household] = await Promise.all([
         Membership.find({ _id: { $in: newcomers }, householdId: me.householdId, userId: { $type: 'objectId' } }).select('userId').lean(),
         Household.findById(me.householdId).select('name').lean(),
      ])
      const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(after.zone).toPlainDate().toString()
      await notifyAccounts(deps.push, {
         userIds: people.flatMap((p) => (p.userId ? [p.userId] : [])),
         kind: 'turns',
         householdName: household?.name ?? 'Your household',
         message: (householdName) => ({
            ...turnMessage({ title: after.title, due: after.due, today, householdName }),
            url: `/chores?household=${me.householdId.toString()}`,
            tag: `turn-${after.itemId}`,
         }),
         ttlSeconds: TTL_SECONDS,
         // A newer turn of the same chore replaces an older one not yet delivered or read (29 characters).
         topic: `turn-${after.itemId}`,
      })
   }

   /** Does anyone with an account in this household have a push device? */
   async function anyDevice(me: MembershipType) {
      const userIds = await Membership.distinct('userId', { householdId: me.householdId, userId: { $type: 'objectId' } })
      return Boolean(await PushSubscription.exists({ userId: { $in: userIds } }))
   }

   const report = (itemId: string) => (error: unknown) => deps.log('turn notification failed', { itemId, error: String(error) })

   return {
      /**
       * Call before a write to a chore (or a new one: nothing to look up). Resolves to what to
       * call once the write succeeded; that runs in the background.
       */
      async watch(me: MembershipType, itemId: string | null, now = new Date()): Promise<(writtenItemId?: string) => void> {
         const nothing = () => {}
         if (!deps.push.configured) return nothing
         try {
            // Nobody here could receive it: spare the chore write the lookup.
            if (!(await anyDevice(me))) return nothing
         } catch (error) {
            report(itemId ?? 'new')(error)
            return nothing
         }
         let before: Turn | null = null
         if (itemId) {
            try {
               before = await nextTurn(me, itemId, now)
            } catch (error) {
               // Without "before", everyone on the next turn would look new: announce nothing.
               report(itemId)(error)
               return nothing
            }
         }
         return (writtenItemId = itemId ?? '') => {
            const after = new Date()
            nextTurn(me, writtenItemId, after)
               .then((turn) => announce(me, before?.memberIds ?? [], turn, after))
               .catch(report(writtenItemId))
         }
      },
   }
}

export type TurnNotifier = ReturnType<typeof createTurnNotifier>
