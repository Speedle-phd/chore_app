import { describe, expect, it } from 'vitest'
import { startsAtScreenEdge, swipeDirection } from './useSwipe'

const from = { x: 200, y: 300, at: 1000 }
const to = (dx: number, dy: number, ms = 200) => ({ x: 200 + dx, y: 300 + dy, at: 1000 + ms })

describe('swipeDirection', () => {
   it('pages forward when the finger moves left, back when it moves right', () => {
      expect(swipeDirection(from, to(-80, 0))).toBe('next')
      expect(swipeDirection(from, to(80, 0))).toBe('prev')
   })

   it('mirrors for right-to-left layouts', () => {
      expect(swipeDirection(from, to(-80, 0), true)).toBe('prev')
      expect(swipeDirection(from, to(80, 0), true)).toBe('next')
   })

   it('needs at least 60 px sideways', () => {
      expect(swipeDirection(from, to(-59, 0))).toBeNull()
      expect(swipeDirection(from, to(-60, 0))).toBe('next')
   })

   it('ignores mostly vertical movements (scrolling)', () => {
      // 90 sideways vs 61 down: 90 < 1.5 × 61 = 91.5
      expect(swipeDirection(from, to(-90, 61))).toBeNull()
      // 90 sideways vs 60 down: exactly 1.5 × → still a swipe
      expect(swipeDirection(from, to(-90, 60))).toBe('next')
      expect(swipeDirection(from, to(10, 200))).toBeNull()
   })

   it('ignores slow movements (dragging an entry after a long press)', () => {
      expect(swipeDirection(from, to(-150, 0, 601))).toBeNull()
      expect(swipeDirection(from, to(-150, 0, 600))).toBe('next')
   })

   it('ignores taps', () => {
      expect(swipeDirection(from, to(0, 0, 80))).toBeNull()
   })
})

describe('startsAtScreenEdge', () => {
   it('leaves 24 px at both edges to the system gestures', () => {
      expect(startsAtScreenEdge(23, 390)).toBe(true)
      expect(startsAtScreenEdge(24, 390)).toBe(false)
      expect(startsAtScreenEdge(366, 390)).toBe(false)
      expect(startsAtScreenEdge(367, 390)).toBe(true)
   })
})
