import { describe, expect, it } from 'vitest'
import { balances, formatEuro, MAX_AMOUNT_CENTS, monthRange, moneyStats, settleUp, splitCents, type Share } from './money'

const people = (...ids: string[]) => ids.map((memberId) => ({ memberId }))
const sharesOf = (result: ReturnType<typeof splitCents>): Share[] => {
   if ('problem' in result) throw new Error(result.problem)
   return result.shares
}

describe('splitCents', () => {
   it('splits equally; the odd cents go to the first people', () => {
      // 10,00\u00a0€ / 3 = 3,33\u00a0€ each, 1 cent left → Ada.
      expect(sharesOf(splitCents(1000, 'equal', people('ada', 'ben', 'cleo')))).toEqual([
         { memberId: 'ada', cents: 334 },
         { memberId: 'ben', cents: 333 },
         { memberId: 'cleo', cents: 333 },
      ])
      // 1 cent among 3: only the first pays.
      expect(sharesOf(splitCents(1, 'equal', people('ada', 'ben', 'cleo'))).map((s) => s.cents)).toEqual([1, 0, 0])
   })

   it('splits by shares with the largest remainders getting the rest', () => {
      // 100,00\u00a0€ at 2:1 → 66,666… and 33,333…: 6666 + 3333 = 9999, the extra cent goes to the larger remainder (Ada, ,666).
      expect(sharesOf(splitCents(10000, 'shares', [{ memberId: 'ada', weight: 2 }, { memberId: 'ben', weight: 1 }]))).toEqual([
         { memberId: 'ada', cents: 6667 },
         { memberId: 'ben', cents: 3333 },
      ])
      // 1,00\u00a0€ at 1:1:1 → 33 each, 1 left with equal remainders → the first.
      expect(sharesOf(splitCents(100, 'shares', [1, 1, 1].map((weight, i) => ({ memberId: `m${i}`, weight })))).map((s) => s.cents)).toEqual([34, 33, 33])
   })

   it('takes exact amounts that add up', () => {
      expect(sharesOf(splitCents(4210, 'exact', [{ memberId: 'ada', cents: 4000 }, { memberId: 'ben', cents: 210 }]))).toEqual([
         { memberId: 'ada', cents: 4000 },
         { memberId: 'ben', cents: 210 },
      ])
      expect(sharesOf(splitCents(500, 'exact', [{ memberId: 'ada', cents: 500 }, { memberId: 'ben', cents: 0 }])).map((s) => s.cents)).toEqual([500, 0])
   })

   it.each([
      ['no amount', () => splitCents(0, 'equal', people('ada')), 'The amount must be between 0,01\u00a0€ and 100.000,00\u00a0€.'],
      ['too much', () => splitCents(MAX_AMOUNT_CENTS + 1, 'equal', people('ada')), 'The amount must be between 0,01\u00a0€ and 100.000,00\u00a0€.'],
      ['fractions of a cent', () => splitCents(10.5, 'equal', people('ada')), 'The amount must be between 0,01\u00a0€ and 100.000,00\u00a0€.'],
      ['nobody', () => splitCents(100, 'equal', []), 'Pick at least one person to split with.'],
      ['someone twice', () => splitCents(100, 'equal', people('ada', 'ada')), 'Each person only once.'],
      ['a missing weight', () => splitCents(100, 'shares', [{ memberId: 'ada', weight: 1 }, { memberId: 'ben' }]), 'Shares are whole numbers from 1 to 100.'],
      ['weight 0', () => splitCents(100, 'shares', [{ memberId: 'ada', weight: 0 }]), 'Shares are whole numbers from 1 to 100.'],
      ['weight 101', () => splitCents(100, 'shares', [{ memberId: 'ada', weight: 101 }]), 'Shares are whole numbers from 1 to 100.'],
      ['a missing amount', () => splitCents(100, 'exact', [{ memberId: 'ada', cents: 100 }, { memberId: 'ben' }]), 'Give each person an amount (0 or more).'],
      ['a negative amount', () => splitCents(100, 'exact', [{ memberId: 'ada', cents: 150 }, { memberId: 'ben', cents: -50 }]), 'Give each person an amount (0 or more).'],
      ['parts not adding up', () => splitCents(4210, 'exact', [{ memberId: 'ada', cents: 4000 }]), 'The parts add up to 40,00\u00a0€, not 42,10\u00a0€.'],
   ])('refuses %s', (_name, run, problem) => {
      expect(run()).toEqual({ problem })
   })
})

describe('balances', () => {
   it('credits the payer, charges the shares and counts payments', () => {
      // Ada pays 30\u00a0€ for all three (10 each); Ben pays 6\u00a0€ split Ben/Cleo (3 each).
      // Ada +30 −10 = +20; Ben −10 +6 −3 = −7; Cleo −10 −3 = −13.
      const expenses = [
         { payerId: 'ada', amountCents: 3000, shares: [{ memberId: 'ada', cents: 1000 }, { memberId: 'ben', cents: 1000 }, { memberId: 'cleo', cents: 1000 }] },
         { payerId: 'ben', amountCents: 600, shares: [{ memberId: 'ben', cents: 300 }, { memberId: 'cleo', cents: 300 }] },
      ]
      expect(Object.fromEntries(balances(expenses, []))).toEqual({ ada: 2000, ben: -700, cleo: -1300 })
      // Cleo pays Ada 13\u00a0€: Cleo settled (left out), Ada +7.
      expect(Object.fromEntries(balances(expenses, [{ fromId: 'cleo', toId: 'ada', amountCents: 1300 }]))).toEqual({ ada: 700, ben: -700 })
   })

   it('is empty when nothing is owed', () => {
      expect(balances([{ payerId: 'ada', amountCents: 500, shares: [{ memberId: 'ada', cents: 500 }] }], []).size).toBe(0)
   })
})

describe('settleUp', () => {
   it('matches the largest debt with the largest credit', () => {
      // +20 Ada, +5 Dan, −7 Ben, −18 Cleo → Cleo pays Ada 18 (Ada +2 left); now Dan is the largest credit: Ben pays Dan 5, then Ada 2.
      const net = new Map([['ada', 2000], ['dan', 500], ['ben', -700], ['cleo', -1800]])
      expect(settleUp(net)).toEqual([
         { fromId: 'cleo', toId: 'ada', cents: 1800 },
         { fromId: 'ben', toId: 'dan', cents: 500 },
         { fromId: 'ben', toId: 'ada', cents: 200 },
      ])
   })

   it('needs at most one transfer fewer than people with a balance, and settles everyone', () => {
      const net = new Map([['a', 1234], ['b', -1], ['c', 999], ['d', -2000], ['e', -232]])
      const transfers = settleUp(net)
      expect(transfers.length).toBeLessThanOrEqual(net.size - 1)
      const after = new Map(net)
      for (const t of transfers) {
         after.set(t.fromId, (after.get(t.fromId) ?? 0) + t.cents)
         after.set(t.toId, (after.get(t.toId) ?? 0) - t.cents)
      }
      expect([...after.values()].every((c) => c === 0)).toBe(true)
   })

   it('suggests nothing when everyone is settled', () => {
      expect(settleUp(new Map())).toEqual([])
   })
})

describe('formatEuro', () => {
   it('writes euros the German way', () => {
      expect(formatEuro(4210)).toBe('42,10\u00a0€')
      expect(formatEuro(123456)).toBe('1.234,56\u00a0€')
   })
})

describe('moneyStats', () => {
   it('sums the household total and my share per month and category; empty months stay', () => {
      const shares = (me: number, ben: number) => [
         { memberId: 'me', cents: me },
         { memberId: 'ben', cents: ben },
      ]
      const stats = moneyStats(
         [
            { date: '2026-10-03', category: 'groceries', amountCents: 4000, shares: shares(2000, 2000) },
            { date: '2026-10-20', category: 'rent', amountCents: 90000, shares: shares(45000, 45000) },
            { date: '2026-10-21', category: 'groceries', amountCents: 1000, shares: shares(0, 1000) },
            { date: '2026-12-01', category: 'leisure', amountCents: 3000, shares: shares(1000, 2000) },
            // Outside the range: left out.
            { date: '2026-09-30', category: 'other', amountCents: 999, shares: shares(999, 0) },
         ],
         'me',
         monthRange('2026-10', '2026-12'),
      )
      expect(stats).toEqual([
         {
            month: '2026-10',
            totalCents: 95000,
            mineCents: 47000,
            categories: [
               { category: 'rent', totalCents: 90000, mineCents: 45000 },
               { category: 'groceries', totalCents: 5000, mineCents: 2000 },
            ],
         },
         { month: '2026-11', totalCents: 0, mineCents: 0, categories: [] },
         { month: '2026-12', totalCents: 3000, mineCents: 1000, categories: [{ category: 'leisure', totalCents: 3000, mineCents: 1000 }] },
      ])
   })

   it('lists months across a year change', () => {
      expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
      expect(monthRange('2026-03', '2026-03')).toEqual(['2026-03'])
   })
})
