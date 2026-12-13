import { describe, expect, it } from 'vitest'
import { entriesByMonth, monthsBefore, parseEuro, previewSplit, today } from './format'

describe('parseEuro', () => {
   it.each([
      ['42', 4200],
      ['42,1', 4210],
      ['42,10', 4210],
      ['42.10', 4210],
      ['0,05', 5],
      ['1.234,56', 123456],
      ['1,234.56', 123456],
      ['12.345.678,90', 1234567890],
      [' € 5 ', 500],
      ['5 €', 500],
   ])('reads %j as %d cents', (text, cents) => {
      expect(parseEuro(text)).toBe(cents)
   })

   it.each(['', 'abc', '-5', '4,2,1', '1.23.4', '5,123', '€', '1e3', '12,345,67', '1.234', '12.345.678', '1,234,5'])('refuses %j', (text) => {
      expect(parseEuro(text)).toBeNull()
   })
})

describe('previewSplit', () => {
   it('matches the server: odd cents to the first people, shares by largest remainder', () => {
      expect([...(previewSplit(1000, 'equal', [{ memberId: 'a' }, { memberId: 'b' }, { memberId: 'c' }]) ?? [])]).toEqual([
         ['a', 334],
         ['b', 333],
         ['c', 333],
      ])
      expect([...(previewSplit(10000, 'shares', [{ memberId: 'a', weight: 2 }, { memberId: 'b', weight: 1 }]) ?? [])]).toEqual([
         ['a', 6667],
         ['b', 3333],
      ])
      expect([...(previewSplit(500, 'exact', [{ memberId: 'a', cents: 200 }, { memberId: 'b' }]) ?? [])]).toEqual([
         ['a', 200],
         ['b', 0],
      ])
   })

   it('is null while the input is incomplete', () => {
      expect(previewSplit(0, 'equal', [{ memberId: 'a' }])).toBeNull()
      expect(previewSplit(100, 'equal', [])).toBeNull()
      expect(previewSplit(100, 'shares', [{ memberId: 'a' }])).toBeNull()
   })
})

describe('months and days', () => {
   it('counts months back across years', () => {
      expect(monthsBefore('2026-03', 2)).toBe('2026-01')
      expect(monthsBefore('2026-03', 3)).toBe('2025-12')
      expect(monthsBefore('2026-01', 13)).toBe('2024-12')
   })

   it('gives the local day', () => {
      expect(today(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
   })
})

describe('entriesByMonth', () => {
   it('mixes expenses and payments, newest day first, then newest entered, grouped by month', () => {
      const e = (id: string, date: string, createdAt: string) => ({ id, date, createdAt })
      const groups = entriesByMonth(
         [e('shop', '2026-12-12', '2026-12-12T10:00:00Z'), e('rent', '2026-11-01', '2026-11-01T08:00:00Z'), e('late', '2026-12-12', '2026-12-13T09:00:00Z')],
         [e('pay', '2026-12-13', '2026-12-13T08:00:00Z')],
      )
      expect(groups.map((g) => [g.month, g.entries.map((x) => `${x.kind}:${x.item.id}`)])).toEqual([
         ['2026-12', ['payment:pay', 'expense:late', 'expense:shop']],
         ['2026-11', ['expense:rent']],
      ])
   })
})
