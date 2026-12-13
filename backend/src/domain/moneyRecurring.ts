import { Temporal } from 'temporal-polyfill'

/**
 * Recurring expenses (plan docs/plans/household-money.md, phase 3): "Netflix, monthly on the 1st",
 * "insurance, yearly on 1 January". Pure: dates are `YYYY-MM-DD`, "today" is passed in.
 *
 * Every due date counts from the start date (start + n × interval), so a payment on the 31st falls
 * on the 30th or 28th in shorter months and is back on the 31st afterwards, never drifting.
 */
export const REPEAT_UNITS = ['week', 'month', 'year'] as const
export type RepeatUnit = (typeof REPEAT_UNITS)[number]
/** "Every 1–12 weeks / months / years". App choice. */
export const MAX_INTERVAL = 12
/** Most due dates one worker run adds for one entry (after the worker was down); the rest follow next run. App choice. */
export const MAX_CATCH_UP = 12

export type Schedule = { unit: RepeatUnit; interval: number; startDate: string; endDate: string | null }
export type Occurrence = { index: number; date: string }

/** The `index`-th due date (0 = the start date). */
export function occurrence(schedule: Schedule, index: number): string {
   const start = Temporal.PlainDate.from(schedule.startDate)
   const n = index * schedule.interval
   const step = schedule.unit === 'week' ? { weeks: n } : schedule.unit === 'month' ? { months: n } : { years: n }
   return start.add(step, { overflow: 'constrain' }).toString()
}

const ended = (schedule: Schedule, date: string) => schedule.endDate !== null && date > schedule.endDate

/** The first due date on or after `date`; null when the schedule has ended by then. */
export function firstOnOrAfter(schedule: Schedule, date: string): Occurrence | null {
   const start = Temporal.PlainDate.from(schedule.startDate)
   const target = Temporal.PlainDate.from(date)
   let index = 0
   if (Temporal.PlainDate.compare(target, start) > 0) {
      // Jump close, then step: the estimate is never past the answer.
      const unit = schedule.unit === 'week' ? 'weeks' : schedule.unit === 'month' ? 'months' : 'years'
      const between = start.until(target, { largestUnit: unit })[unit]
      index = Math.max(0, Math.floor(between / schedule.interval) - 1)
   }
   while (occurrence(schedule, index) < date) index++
   const found = occurrence(schedule, index)
   return ended(schedule, found) ? null : { index, date: found }
}

/** Due dates from `fromIndex` up to and including `today`, before the end, at most `max`. */
export function dueUpTo(schedule: Schedule, fromIndex: number, today: string, max = MAX_CATCH_UP): Occurrence[] {
   const due: Occurrence[] = []
   for (let index = fromIndex; due.length < max; index++) {
      const date = occurrence(schedule, index)
      if (date > today || ended(schedule, date)) break
      due.push({ index, date })
   }
   return due
}

/** After `index`: the next due date, or null when the schedule has ended. */
export function nextAfter(schedule: Schedule, index: number): Occurrence | null {
   const date = occurrence(schedule, index + 1)
   return ended(schedule, date) ? null : { index: index + 1, date }
}

/** Today's date in a time zone. */
export const localDate = (now: Date, timeZone: string) => Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(timeZone).toPlainDate().toString()
