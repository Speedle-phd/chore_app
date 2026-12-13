import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, ME_KEY } from '@/api/client'
import type { User } from '@/features/auth/authApi'
import type { DeliveryResult, NotificationKind } from './format'
import { repairStep, resentEndpoint, sameKey, setResentEndpoint, setWantedFor, wantedFor } from './keepSubscribed'
import { browserPushSupport, keyBytes } from './support'

/** Server: backend/src/push/ (pushRoutes, pushService). */
export type PushDevice = { id: string; endpoint: string; userAgent: string; createdAt: string; lastSuccessAt: string | null }

const KEY_KEY = ['push', 'key'] as const
const DEVICES_KEY = ['push', 'devices'] as const
const THIS_DEVICE_KEY = ['push', 'this-device'] as const

/** null = push isn't set up on this server. */
export function usePushKey() {
   return useQuery({
      queryKey: KEY_KEY,
      queryFn: async () => (await api.get<{ publicKey: string | null }>('/account/push/key')).data.publicKey,
      staleTime: Infinity,
   })
}

const fetchDevices = async () => (await api.get<PushDevice[]>('/account/push/subscriptions')).data

export function usePushDevices() {
   return useQuery({ queryKey: DEVICES_KEY, queryFn: fetchDevices })
}

async function registration() {
   return (await navigator.serviceWorker.getRegistration()) ?? null
}

/** This browser's push endpoint, if it subscribed (null otherwise). */
export function useThisDeviceEndpoint() {
   return useQuery({
      queryKey: THIS_DEVICE_KEY,
      queryFn: async () => (await (await registration())?.pushManager.getSubscription())?.endpoint ?? null,
   })
}

/** Is this browser one of my devices on the server? */
export function useThisDeviceOn() {
   const devices = usePushDevices()
   const endpoint = useThisDeviceEndpoint()
   return {
      isPending: devices.isPending || endpoint.isPending,
      on: Boolean(endpoint.data && devices.data?.some((d) => d.endpoint === endpoint.data)),
   }
}

function refreshDevices(queryClient: QueryClient) {
   void queryClient.invalidateQueries({ queryKey: ['push'] })
   // Whether I can be sniffed changed.
   void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'household' && q.queryKey[2] === 'sniff' })
}

function useRefreshDevices() {
   const queryClient = useQueryClient()
   return () => refreshDevices(queryClient)
}

export class PermissionDeniedError extends Error {}

/**
 * Turn on notifications for this browser. Asks for permission (only ever from this click), then
 * subscribes with the server's key and saves the subscription.
 */
export function useEnableThisDevice() {
   const queryClient = useQueryClient()
   const refresh = useRefreshDevices()
   return useMutation({
      mutationFn: async (publicKey: string) => {
         const permission = await Notification.requestPermission()
         if (permission !== 'granted') throw new PermissionDeniedError('Notifications are blocked for Hearth in this browser. Allow them in the site settings (the icon left of the address), then try again.')
         const reg = await navigator.serviceWorker.ready
         const subscription =
            (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
         const device = (await api.post<PushDevice>('/account/push/subscriptions', subscription.toJSON())).data
         setWantedFor(queryClient.getQueryData<User>(ME_KEY)?.id ?? null)
         return device
      },
      onSettled: refresh,
   })
}

/** Remove a device; for this browser also drop its subscription, so nothing arrives any more. */
export function useRemoveDevice() {
   const refresh = useRefreshDevices()
   return useMutation({
      mutationFn: async (device: PushDevice) => {
         await api.delete(`/account/push/subscriptions/${device.id}`)
         const mine = await (await registration())?.pushManager.getSubscription()
         if (mine?.endpoint === device.endpoint) {
            setWantedFor(null)
            await mine.unsubscribe()
         }
      },
      onSettled: refresh,
   })
}

export function useTestPush() {
   const refresh = useRefreshDevices()
   return useMutation({
      mutationFn: async () => (await api.post<DeliveryResult>('/account/push/test')).data,
      // Expired devices were removed on the server.
      onSettled: refresh,
   })
}

export function useSetNotifications() {
   const queryClient = useQueryClient()
   return useMutation({
      mutationFn: async (input: Partial<Record<NotificationKind, boolean>>) => (await api.patch<User>('/account/notifications', input)).data,
      // Only the switches this call changed: with two quick switches, the earlier answer may
      // arrive last and would otherwise put the other one back.
      onSuccess: (user, input) =>
         queryClient.setQueryData<User>(ME_KEY, (old) => {
            if (!old) return user
            const changed = Object.fromEntries(Object.keys(input).map((k) => [k, user.notifications[k as NotificationKind]]))
            return { ...old, notifications: { ...old.notifications, ...changed } }
         }),
   })
}

/**
 * On sign-out: this browser stops receiving the account's notifications. Uses the API while the
 * session still exists; the browser-side unsubscribe happens even when that fails (offline,
 * session already expired), and the push service then reports the subscription as gone, so the
 * server deletes it on the next send.
 */
export async function forgetThisDevice() {
   setWantedFor(null)
   if (!('serviceWorker' in navigator)) return
   const subscription = await (await registration())?.pushManager.getSubscription()
   if (!subscription) return
   try {
      const devices = (await api.get<PushDevice[]>('/account/push/subscriptions')).data
      const mine = devices.find((d) => d.endpoint === subscription.endpoint)
      if (mine) await api.delete(`/account/push/subscriptions/${mine.id}`)
   } finally {
      await subscription.unsubscribe()
   }
}

/** Once per page load and account: a remount of the layout must not start a second repair while
 * one runs, as two at once would each replace the other's new subscription. */
let repairedFor: string | null = null

/**
 * On app start: if this browser lost its subscription, or the server no longer has it, subscribe
 * again without a tap (see keepSubscribed.ts). Only where notifications were switched on here for
 * this account and are still allowed. Quiet: on failure the switch simply shows "off", as before.
 */
export function useKeepThisDeviceSubscribed(userId: string | undefined) {
   const queryClient = useQueryClient()
   const publicKey = usePushKey().data
   useEffect(() => {
      if (!userId || !publicKey || repairedFor === userId || browserPushSupport() !== 'ready' || typeof Notification === 'undefined') return
      repairedFor = userId
      repairThisDevice(queryClient, userId, publicKey).then(
         (changed) => changed && refreshDevices(queryClient),
         (error: unknown) => console.warn('Couldn’t renew this device’s notifications', error),
      )
   }, [queryClient, userId, publicKey])
}

async function repairThisDevice(queryClient: QueryClient, userId: string, publicKey: string) {
   const reg = await registration()
   if (!reg) return false
   const subscription = await reg.pushManager.getSubscription()
   const devices = await queryClient.fetchQuery({ queryKey: DEVICES_KEY, queryFn: fetchDevices })
   const key = keyBytes(publicKey)
   const step = repairStep({
      permission: Notification.permission,
      wantedFor: wantedFor(),
      resent: resentEndpoint(),
      me: userId,
      subscription: subscription && { endpoint: subscription.endpoint, keyMatches: sameKey(subscription.options.applicationServerKey, key) },
      serverEndpoints: devices.map((d) => d.endpoint),
   })
   if (step === 'adopt') setWantedFor(userId)
   // The re-sent mark stays while the subscription works: clearing it whenever the server lists it
   // would let a dead one be re-sent, deleted on the next push and re-sent forever.
   if (step === 'none' || step === 'adopt') return false
   if (step === 'send' && subscription) {
      await api.post<PushDevice>('/account/push/subscriptions', subscription.toJSON())
      setResentEndpoint(subscription.endpoint)
      return true
   }
   if (step === 'renew' && subscription) {
      // Its server entry goes too, or each replacement would leave a dead device behind (and push
      // out real ones beyond MAX_PUSH_DEVICES).
      const old = devices.find((d) => d.endpoint === subscription.endpoint)
      if (old) await api.delete(`/account/push/subscriptions/${old.id}`)
      await subscription.unsubscribe()
   }
   const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
   await api.post<PushDevice>('/account/push/subscriptions', fresh.toJSON())
   setResentEndpoint(null)
   return true
}
