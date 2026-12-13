import { describe, expect, it } from 'vitest'
import { dueUpTo, firstOnOrAfter, localDate, nextAfter, occurrence, type Schedule } from './moneyRecurring'

const monthly = (startDate: string, extra: Partial<Schedule> = {}): Schedule => ({ unit: 'month', interval: 1, startDate, endDate: null, ...extra })

describe('occurrence', () => {
   it('counts every date from the start: the 31st becomes the 30th or 28th/29th and comes back', () => {
      const s = monthly('2026-01-31')
      expect([0, 1, 2, 3, 4].map((i) => occurrence(s, i))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'])
      expect(occurrence(monthly('2027-01-31'), 1)).toBe('2027-02-28')
      expect(occurrence(monthly('2028-01-31'), 1)).toBe('2028-02-29')
   })

   it('weeks, every N, and years (29 February → 28 February)', () => {
      expect(occurrence({ unit: 'week', interval: 2, startDate: '2026-12-28', endDate: null }, 1)).toBe('2027-01-11')
      expect(occurrence(monthly('2026-01-01', { interval: 3 }), 2)).toBe('2026-07-01')
      expect(occurrence({ unit: 'year', interval: 1, startDate: '2028-02-29', endDate: null }, 1)).toBe('2029-02-28')
   })
})

describe('firstOnOrAfter', () => {
   it('a start in the past: the next due date from today, not the missed ones', () => {
      // Netflix since 1 January; set up on 13 December → next on 1 January 2027 (index 12).
      expect(firstOnOrAfter(monthly('2026-01-01'), '2026-12-13')).toEqual({ index: 12, date: '2027-01-01' })
      // Due today counts.
      expect(firstOnOrAfter(monthly('2026-01-13'), '2026-12-13')).toEqual({ index: 11, date: '2026-12-13' })
      // A start in the future is the first one.
      expect(firstOnOrAfter(monthly('2027-02-01'), '2026-12-13')).toEqual({ index: 0, date: '2027-02-01' })
      expect(firstOnOrAfter({ unit: 'year', interval: 1, startDate: '2020-01-01', endDate: null }, '2026-12-13')).toEqual({ index: 7, date: '2027-01-01' })
      expect(firstOnOrAfter({ unit: 'week', interval: 1, startDate: '2026-12-01', endDate: null }, '2026-12-13')).toEqual({ index: 2, date: '2026-12-15' })
   })

   it('null once the end has passed', () => {
      expect(firstOnOrAfter(monthly('2026-01-01', { endDate: '2026-12-31' }), '2026-12-13')).toBeNull()
      expect(firstOnOrAfter(monthly('2026-01-01', { endDate: '2027-01-01' }), '2026-12-13')).toEqual({ index: 12, date: '2027-01-01' })
   })
})

describe('dueUpTo and nextAfter', () => {
   it('lists what is due up to today, at most max, and stops at the end', () => {
      const s = monthly('2026-09-01')
      expect(dueUpTo(s, 0, '2026-12-13')).toEqual([
         { index: 0, date: '2026-09-01' },
         { index: 1, date: '2026-10-01' },
         { index: 2, date: '2026-11-01' },
         { index: 3, date: '2026-12-01' },
      ])
      expect(dueUpTo(s, 0, '2026-12-13', 2)).toHaveLength(2)
      expect(dueUpTo(s, 4, '2026-12-13')).toEqual([])
      expect(dueUpTo(monthly('2026-09-01', { endDate: '2026-10-15' }), 0, '2026-12-13').map((o) => o.date)).toEqual(['2026-09-01', '2026-10-01'])
      expect(nextAfter(s, 3)).toEqual({ index: 4, date: '2027-01-01' })
      expect(nextAfter(monthly('2026-09-01', { endDate: '2026-12-31' }), 3)).toBeNull()
   })
})

describe('localDate', () => {
   it('gives the local day', () => {
      // 23:30 UTC on 31 December is already 1 January in Berlin.
      expect(localDate(new Date('2026-12-31T23:30:00Z'), 'Europe/Berlin')).toBe('2027-01-01')
      expect(localDate(new Date('2026-12-31T23:30:00Z'), 'America/New_York')).toBe('2026-12-31')
   })
})
