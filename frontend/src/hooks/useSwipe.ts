import { useEffect, useRef, type RefObject } from 'react'

export type Swipe = 'prev' | 'next'
type Point = { x: number; y: number; at: number }

/** App choices: what counts as a page swipe (not a scroll, tap, long-press drag or the system back gesture). */
export const SWIPE = {
   /** Shortest sideways movement in CSS px. */
   minDistance: 60,
   /** Slower movements are drags (FullCalendar starts moving an entry after a long press). */
   maxMs: 600,
   /** Sideways must clearly win over up/down, or it's a scroll. */
   ratio: 1.5,
   /** Touches starting this close to the screen edge belong to the phone's back/forward gesture. */
   edge: 24,
} as const

/** Which way to page for a finished touch; null for anything that isn't a quick sideways swipe. */
export function swipeDirection(start: Point, end: Point, rtl = false): Swipe | null {
   const dx = end.x - start.x
   const dy = end.y - start.y
   if (end.at - start.at > SWIPE.maxMs) return null
   if (Math.abs(dx) < SWIPE.minDistance || Math.abs(dx) < SWIPE.ratio * Math.abs(dy)) return null
   // Finger moves left → the next page comes in from the right (mirrored for right-to-left).
   return dx < 0 !== rtl ? 'next' : 'prev'
}

export const startsAtScreenEdge = (x: number, screenWidth: number) => x < SWIPE.edge || x > screenWidth - SWIPE.edge

/**
 * Calls `onSwipe` for one-finger sideways swipes on the element (touch events only, so the mouse
 * keeps dragging; a stylus on Android sends touch events and counts as a finger). `cancel()` makes
 * the current touch not count, e.g. once it started dragging something.
 */
export function useSwipe(ref: RefObject<HTMLElement | null>, onSwipe: (swipe: Swipe) => void, rtl = false) {
   const latest = useRef(onSwipe)
   const start = useRef<Point | null>(null)
   useEffect(() => {
      latest.current = onSwipe
   })
   useEffect(() => {
      const el = ref.current
      if (!el) return
      const onStart = (e: TouchEvent) => {
         const touch = e.touches[0]
         const inDialog = e.target instanceof Element && e.target.closest('[role="dialog"]')
         start.current =
            e.touches.length === 1 && touch && !inDialog && !startsAtScreenEdge(touch.clientX, window.innerWidth)
               ? { x: touch.clientX, y: touch.clientY, at: e.timeStamp }
               : null // a second finger (pinch) cancels
      }
      const onEnd = (e: TouchEvent) => {
         const touch = e.changedTouches[0]
         const from = start.current
         start.current = null
         if (!from || !touch || e.touches.length > 0) return
         const swipe = swipeDirection(from, { x: touch.clientX, y: touch.clientY, at: e.timeStamp }, rtl)
         if (swipe) latest.current(swipe)
      }
      const onCancel = () => {
         start.current = null
      }
      el.addEventListener('touchstart', onStart, { passive: true })
      el.addEventListener('touchend', onEnd, { passive: true })
      el.addEventListener('touchcancel', onCancel, { passive: true })
      return () => {
         el.removeEventListener('touchstart', onStart)
         el.removeEventListener('touchend', onEnd)
         el.removeEventListener('touchcancel', onCancel)
      }
   }, [ref, rtl])
   return {
      cancel: () => {
         start.current = null
      },
   }
}
