import { describe, expect, it } from 'vitest'
import { householdKeys } from './invalidation'

describe('householdKeys', () => {
   it('refetches calendar views at once and statistics and balances after a burst settles', () => {
      const { now, later } = householdKeys('h1', ['calendar'])
      expect(now).toContainEqual(['household', 'h1', 'chores'])
      expect(now).not.toContainEqual(['household', 'h1', 'stats'])
      expect(later).toEqual([
         ['household', 'h1', 'stats'],
         ['household', 'h1', 'rewards'],
      ])
   })

   it('refetches balances at once for reward changes and the motivation switches', () => {
      expect(householdKeys('h1', ['rewards'])).toEqual({ now: [['household', 'h1', 'rewards']], later: [] })
      expect(householdKeys('h1', ['household']).now).toContainEqual(['household', 'h1', 'stats'])
   })

   it('refreshes who can be sniffed on device or switch changes', () => {
      expect(householdKeys('h1', ['sniff'])).toEqual({ now: [['household', 'h1', 'sniff']], later: [] })
      expect(householdKeys('h1', ['household']).now).toContainEqual(['household', 'h1', 'sniff'])
   })
})
