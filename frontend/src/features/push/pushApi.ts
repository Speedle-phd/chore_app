import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ME_KEY } from '@/api/client'
import type { User } from '@/features/auth/authApi'
import type { DeliveryResult } from './format'
import { keyBytes } from './support'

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

export function usePushDevices() {
   return useQuery({
      queryKey: DEVICES_KEY,
      queryFn: async () => (await api.get<PushDevice[]>('/account/push/subscriptions')).data,
   })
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

function useRefreshDevices() {
   const queryClient = useQueryClient()
   return () => {
      void queryClient.invalidateQueries({ queryKey: ['push'] })
      // Whether I can be sniffed changed.
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'household' && q.queryKey[2] === 'sniff' })
   }
}

export class PermissionDeniedError extends Error {}

/**
 * Turn on notifications for this browser. Asks for permission (only ever from this click), then
 * subscribes with the server's key and saves the subscription.
 */
export function useEnableThisDevice() {
   const refresh = useRefreshDevices()
   return useMutation({
      mutationFn: async (publicKey: string) => {
         const permission = await Notification.requestPermission()
         if (permission !== 'granted') throw new PermissionDeniedError('Notifications are blocked for Hearth in this browser. Allow them in the site settings (the icon left of the address), then try again.')
         const reg = await navigator.serviceWorker.ready
         const subscription =
            (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
         return (await api.post<PushDevice>('/account/push/subscriptions', subscription.toJSON())).data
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
         if (mine?.endpoint === device.endpoint) await mine.unsubscribe()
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
      mutationFn: async (input: { sniff: boolean }) => (await api.patch<User>('/account/notifications', input)).data,
      onSuccess: (user) => queryClient.setQueryData(ME_KEY, user),
   })
}

/**
 * On sign-out: this browser stops receiving the account's notifications. Uses the API while the
 * session still exists; the browser-side unsubscribe happens even when that fails (offline,
 * session already expired), and the push service then reports the subscription as gone, so the
 * server deletes it on the next send.
 */
export async function forgetThisDevice() {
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
