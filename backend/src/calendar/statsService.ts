import { Types } from 'mongoose'
import { Temporal } from 'temporal-polyfill'
import { BADGES, memberBadges } from '../domain/badges'
import { activitySeries, choreStats, creditedCompletions, fairShare, memberStats, streaks, totals, type MemberStats, type StatsRow } from '../domain/stats'
import { NotFoundError } from '../errors'
import { CalendarItem } from '../models/calendarItemModel'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { Occurrence } from '../models/occurrenceModel'
import type { CalendarService } from './calendarService'
import type { CalendarInstance } from './calendarViews'

/** History is loaded in chunks this long (expansion caps instances per item and call). */
const CHUNK_DAYS = 365
/** Households × time zones whose chore history is kept in memory (least recently used dropped). */
const MAX_CACHED_HISTORIES = 100
/** Chores can be marked this many days early, so history runs this far past today. */
const AHEAD_DAYS = 8
/** Periods longer than this are shown per week instead of per day. */
const DAILY_UP_TO_DAYS = 45
/** Latest done/skipped entries on a member overview. App choice. */
const RECENT_COMPLETIONS = 10

export type StatsQuery = { from: string; to: string; tz: string }

/** One chore occurrence as the statistics need it. */
function toRow(i: CalendarInstance, tz: string): StatsRow | null {
   if (!i.chore) return null
   const zoned = (local: string) =>
      i.allDay ? Temporal.PlainDate.from(local).toZonedDateTime({ timeZone: tz }) : Temporal.Instant.from(local).toZonedDateTimeISO(tz)
   return {
      itemId: i.itemId,
      title: i.title,
      effort: i.chore.effort,
      mode: i.chore.assignmentMode,
      date: zoned(i.start).toPlainDate().toString(),
      due: zoned(i.end).epochMilliseconds,
      assignees: i.memberIds,
      state: i.chore.state,
      overdue: i.chore.overdue,
      completions: i.chore.completions.map((c) => ({ memberId: c.memberId, status: c.status, at: Date.parse(c.at) })),
   }
}

const startOf = (d: Temporal.PlainDate, tz: string) => d.toZonedDateTime({ timeZone: tz }).toInstant()

/**
 * Cached history: per household and time zone, per chore, its occurrences that have completions
 * (all that all-time figures use: points, streaks, badges, activity, latest). A chore's rows stay
 * valid while its fingerprint is unchanged: the item's updatedAt plus the number and newest
 * updatedAt of its occurrence documents. Every write to a chore or one of its occurrences changes
 * that (Mongoose timestamps; deletions change the count), so a tick only re-expands that chore,
 * through the same calendar listing as before. Nothing is stored in the database.
 * Assumes a statistics request and two writes to the same chore never share one millisecond
 * (a second write in that millisecond could keep the fingerprint).
 */
type CachedHistory = Map<string, { fingerprint: string; rows: StatsRow[] }>

export function createStatsService(calendar: CalendarService) {
   const cache = new Map<string, CachedHistory>()
   /** One refresh per household and zone at a time; concurrent requests wait for it, then hit the cache. */
   const pending = new Map<string, Promise<unknown>>()

   /** Chore occurrences between two dates (in chunks); `itemIds` limits it to those chores. */
   async function history(me: MembershipType, start: Temporal.PlainDate, end: Temporal.PlainDate, tz: string, now: Date, itemIds?: string[]) {
      const byId = new Map<string, StatsRow>()
      for (let from = start; Temporal.PlainDate.compare(from, end) < 0; from = from.add({ days: CHUNK_DAYS })) {
         const to = Temporal.PlainDate.compare(from.add({ days: CHUNK_DAYS }), end) < 0 ? from.add({ days: CHUNK_DAYS }) : end
         const query = { from: startOf(from, tz).toString(), to: startOf(to, tz).toString(), tz, kinds: ['chore' as const], ...(itemIds ? { itemIds } : {}) }
         for (const i of await calendar.list(me, query, now)) {
            const row = toRow(i, tz)
            // Occurrences on a chunk boundary come twice.
            if (row) byId.set(i.id, row)
         }
      }
      return [...byId.values()]
   }

   /** Every chore occurrence with a completion, from each chore's first occurrence to a week ahead. */
   async function completedRows(me: MembershipType, tz: string, now: Date): Promise<StatsRow[]> {
      const key = `${me.householdId.toString()}|${tz}`
      const run = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => refresh(me, key, tz, now))
      pending.set(key, run)
      try {
         return await run
      } finally {
         if (pending.get(key) === run) pending.delete(key)
      }
   }

   async function refresh(me: MembershipType, key: string, tz: string, now: Date): Promise<StatsRow[]> {
      const householdId = new Types.ObjectId(me.householdId.toString())
      const [items, stamps] = await Promise.all([
         CalendarItem.find({ householdId, kind: 'chore' }).select('_id updatedAt rangeStart').lean(),
         Occurrence.aggregate<{ _id: Types.ObjectId; count: number; last: Date | null }>([
            { $match: { householdId } },
            { $group: { _id: '$itemId', count: { $sum: 1 }, last: { $max: '$updatedAt' } } },
         ]),
      ])
      const stampOf = new Map(stamps.map((s) => [s._id.toString(), s]))
      const fingerprintOf = (item: (typeof items)[number]) => {
         const s = stampOf.get(item._id.toString())
         return `${item.updatedAt.getTime()}|${s?.count ?? 0}|${s?.last?.getTime() ?? 0}`
      }

      const cached: CachedHistory = cache.get(key) ?? new Map()
      cache.delete(key) // re-inserted below: most recently used last
      const current = new Set(items.map((i) => i._id.toString()))
      for (const id of cached.keys()) if (!current.has(id)) cached.delete(id)

      const stale = items.filter((item) => cached.get(item._id.toString())?.fingerprint !== fingerprintOf(item))
      if (stale.length) {
         const earliest = Math.min(...stale.map((i) => i.rangeStart.getTime()))
         // rangeStart of all-day items is a UTC midnight: a day of padding covers every zone.
         const start = Temporal.Instant.fromEpochMilliseconds(earliest).toZonedDateTimeISO(tz).toPlainDate().subtract({ days: 1 })
         const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(tz).toPlainDate()
         const ids = stale.map((i) => i._id.toString())
         const rows = await history(me, start, today.add({ days: AHEAD_DAYS }), tz, now, ids)
         const byItem = Map.groupBy(
            rows.filter((r) => r.completions.length),
            (r) => r.itemId,
         )
         for (const item of stale) cached.set(item._id.toString(), { fingerprint: fingerprintOf(item), rows: byItem.get(item._id.toString()) ?? [] })
      }

      cache.set(key, cached)
      while (cache.size > MAX_CACHED_HISTORIES) cache.delete(cache.keys().next().value as string)
      return [...cached.values()].flatMap((c) => c.rows)
   }

   /** Everything both views need: the household's settings, all chore history, the period's per-member figures. */
   async function load(me: MembershipType, query: StatsQuery, now: Date) {
      const household = await Household.findById(me.householdId).lean()
      if (!household) throw new NotFoundError('Household not found')
      const motivation = {
         leaderboard: household.motivation?.leaderboard ?? true,
         badges: household.motivation?.badges ?? true,
         streaks: household.motivation?.streaks ?? true,
      }
      const tz = query.tz
      const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(tz).toPlainDate()
      const founded = Temporal.Instant.fromEpochMilliseconds(household.createdAt.getTime()).toZonedDateTimeISO(tz).toPlainDate()
      const firstDay = Temporal.PlainDate.compare(query.from, founded) < 0 ? Temporal.PlainDate.from(query.from) : founded
      const tomorrow = today.add({ days: 1 })
      const periodEnd = Temporal.PlainDate.compare(query.to, tomorrow) < 0 ? Temporal.PlainDate.from(query.to) : tomorrow
      const [completed, period] = await Promise.all([
         completedRows(me, tz, now),
         // The period's own figures (missed, open, per chore) need every occurrence: listed fresh.
         history(me, Temporal.PlainDate.from(query.from), periodEnd, tz, now),
      ])
      // All-time figures: occurrences that started by today and were still running on the first day.
      const since = startOf(firstDay, tz).epochMilliseconds
      const todayText = today.toString()
      const rows = completed.filter((r) => r.date <= todayText && r.due > since)
      const inPeriod = period.filter((r) => r.date >= query.from && r.date < query.to)

      const memberships = await Membership.find({ householdId: me.householdId }).sort({ createdAt: 1 }).lean()
      const perMember = memberStats(inPeriod, memberships.map((m) => m._id.toString()))
      const periodPoints = perMember.reduce((sum, m) => sum + m.points, 0)
      const doneDays = new Map<string, string[]>()
      for (const row of rows) {
         for (const c of creditedCompletions(row)) {
            const day = Temporal.Instant.fromEpochMilliseconds(c.at).toZonedDateTimeISO(tz).toPlainDate().toString()
            const days = doneDays.get(c.memberId)
            if (days) days.push(day)
            else doneDays.set(c.memberId, [day])
         }
      }
      const days = Temporal.PlainDate.from(query.from).until(query.to, { largestUnit: 'day' }).days
      const bucket = days > DAILY_UP_TO_DAYS ? ('week' as const) : ('day' as const)

      // Streaks are always computed (badge progress needs them); the switch only decides whether they're shown.
      const memberView = (m: MemberStats) => {
         const streak = streaks(doneDays.get(m.memberId) ?? [], today.toString())
         const badges = motivation.badges ? memberBadges(rows, m.memberId, tz, streak.current) : null
         return {
            ...m,
            share: periodPoints ? m.points / periodPoints : null,
            streak: motivation.streaks ? streak : null,
            badges: badges ? badges.earned.map((b) => ({ id: b.id, earnedAt: new Date(b.earnedAt).toISOString() })) : null,
            progress: badges ? badges.progress : null,
         }
      }
      const badgeCatalog = motivation.badges ? BADGES.map(({ id, name, description, animal, accessory, goal }) => ({ id, name, description, animal, accessory, goal })) : []
      return { motivation, tz, today, rows, inPeriod, perMember, memberView, bucket, badgeCatalog }
   }

   return {
      /**
       * All points ever earned, per member (reward balances). Chores can be marked up to 7 days
       * early, so history runs to 8 days ahead: every existing completion counts, whatever the zone.
       */
      async earned(me: MembershipType, memberIds: string[], now: Date): Promise<Map<string, number>> {
         const tz = 'UTC'
         const end = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(tz).toPlainDate().add({ days: AHEAD_DAYS }).toString()
         const rows = (await completedRows(me, tz, now)).filter((r) => r.date < end)
         return new Map(memberStats(rows, memberIds).map((m) => [m.memberId, m.points]))
      },

      async stats(me: MembershipType, query: StatsQuery, now: Date) {
         const { motivation, tz, today, rows, inPeriod, perMember, memberView, bucket, badgeCatalog } = await load(me, query, now)
         return {
            from: query.from,
            to: query.to,
            today: today.toString(),
            bucket,
            motivation,
            fairShare: fairShare(perMember),
            totals: totals(inPeriod),
            members: perMember.map(memberView),
            chores: choreStats(inPeriod),
            series: activitySeries(rows, query.from, query.to, tz, bucket),
            badgeCatalog,
         }
      },

      /** One member's overview: their figures, rank, badges with progress, activity and latest completions. */
      async member(me: MembershipType, memberId: string, query: StatsQuery, now: Date) {
         const { motivation, tz, today, rows, perMember, memberView, bucket, badgeCatalog } = await load(me, query, now)
         const mine = perMember.find((m) => m.memberId === memberId)
         if (!mine) throw new NotFoundError('Member not found')
         const ranking = [...perMember].filter((m) => m.points > 0).sort((a, b) => b.points - a.points)
         // Their credited completions only, so the chart shows their points.
         const theirs = rows.map((row) => ({
            ...row,
            mode: 'everyone' as const,
            assignees: [memberId],
            completions: creditedCompletions(row).filter((c) => c.memberId === memberId),
         }))
         const recent = rows
            .flatMap((row) =>
               row.completions
                  .filter((c) => c.memberId === memberId)
                  .map((c) => ({ itemId: row.itemId, title: row.title, date: row.date, status: c.status, at: c.at })),
            )
            .sort((a, b) => b.at - a.at)
            .slice(0, RECENT_COMPLETIONS)
            .map((c) => ({ ...c, at: new Date(c.at).toISOString() }))
         return {
            from: query.from,
            to: query.to,
            today: today.toString(),
            bucket,
            motivation,
            member: memberView(mine),
            rank: motivation.leaderboard && mine.points > 0 ? ranking.findIndex((m) => m.memberId === memberId) + 1 : null,
            ranked: ranking.length,
            series: activitySeries(theirs, query.from, query.to, tz, bucket),
            recent,
            badgeCatalog,
         }
      },
   }
}

export type StatsService = ReturnType<typeof createStatsService>
