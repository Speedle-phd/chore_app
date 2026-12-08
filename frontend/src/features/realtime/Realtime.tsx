import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ME_KEY } from '@/api/client'
import type { ServerToClientEvents } from './contracts'
import { householdKeys, userKeys } from './invalidation'
import { socket } from './socket'

/** Statistics and balances refetch once calendar notices pause this long… */
const SETTLE_MS = 2_000
/** …or at the latest this long after the first one of a burst. */
const MAX_WAIT_MS = 10_000

/**
 * Keeps the live connection open while signed in and turns server notices into
 * cache invalidations; the affected screens refetch through the normal API.
 */
export function RealtimeConnection() {
   const queryClient = useQueryClient()

   useEffect(() => {
      // While one of our own writes is in flight, a refetch could return data from before it and
      // overwrite the optimistic update (a brief flip back). Hold notices until our writes settle.
      const held: (readonly unknown[])[] = []
      const flush = () => {
         if (queryClient.isMutating() > 0 || !held.length) return
         // Once per key: each invalidation cancels and restarts a fetch already under way.
         const keys = new Map(held.splice(0).map((key) => [JSON.stringify(key), key]))
         for (const queryKey of keys.values()) void queryClient.invalidateQueries({ queryKey })
      }
      const unsubscribe = queryClient.getMutationCache().subscribe(flush)
      const invalidate = (keys: readonly (readonly unknown[])[]) => {
         held.push(...keys)
         flush()
      }
      const waiting: (readonly unknown[])[] = []
      let settleTimer: ReturnType<typeof setTimeout> | undefined
      let maxTimer: ReturnType<typeof setTimeout> | undefined
      const release = () => {
         clearTimeout(settleTimer)
         clearTimeout(maxTimer)
         maxTimer = undefined
         invalidate(waiting.splice(0))
      }
      const invalidateLater = (keys: readonly (readonly unknown[])[]) => {
         if (!keys.length) return
         waiting.push(...keys)
         clearTimeout(settleTimer)
         settleTimer = setTimeout(release, SETTLE_MS)
         maxTimer ??= setTimeout(release, MAX_WAIT_MS)
      }
      const onHousehold: ServerToClientEvents['household:changed'] = (e) => {
         const { now, later } = householdKeys(e.householdId, e.topics)
         invalidate(now)
         invalidateLater(later)
      }
      const onUser: ServerToClientEvents['user:changed'] = (e) => invalidate(userKeys(e.topics))
      let connectedBefore = false
      const onConnect = () => {
         // After a reconnect, events may have been missed: refetch what's on screen.
         if (connectedBefore) {
            invalidate([['household'], ['households'], ['invitations', 'mine'], ME_KEY])
         }
         connectedBefore = true
      }
      const onDisconnect = (reason: string) => {
         // The server cut us off (logout elsewhere, revoked device, password change): re-check the session.
         if (reason === 'io server disconnect') void queryClient.invalidateQueries({ queryKey: ME_KEY })
      }
      const onConnectError = (error: Error) => {
         if (error.message === 'Not signed in') void queryClient.invalidateQueries({ queryKey: ME_KEY })
      }

      socket.on('household:changed', onHousehold)
      socket.on('user:changed', onUser)
      socket.on('connect', onConnect)
      socket.on('disconnect', onDisconnect)
      socket.on('connect_error', onConnectError)
      socket.connect()
      return () => {
         clearTimeout(settleTimer)
         clearTimeout(maxTimer)
         unsubscribe()
         socket.off('household:changed', onHousehold)
         socket.off('user:changed', onUser)
         socket.off('connect', onConnect)
         socket.off('disconnect', onDisconnect)
         socket.off('connect_error', onConnectError)
         socket.disconnect()
      }
   }, [queryClient])

   return null
}
