import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { DeliveryResult } from '@/features/push/format'

/** Server: backend/src/sniff/ and domain/sniff.ts. */
export type SniffStatus = 'ready' | 'no-account' | 'muted' | 'no-devices'
export type SniffTargets = {
   /** false = push isn't set up on this server */
   configured: boolean
   members: { memberId: string; status: SniffStatus; cooldownSeconds: number }[]
}

/** Shown under a name that can't be picked. */
export const STATUS_TEXT: Record<SniffStatus, string> = {
   ready: 'Ready',
   'no-account': 'No account',
   muted: 'Notifications off',
   'no-devices': 'Hasn’t turned on notifications',
}

const targetsKey = (hid: string) => ['household', hid, 'sniff'] as const

export function useSniffTargets(hid: string, enabled = true) {
   return useQuery({
      queryKey: targetsKey(hid),
      queryFn: async () => (await api.get<SniffTargets>(`/households/${hid}/sniff`)).data,
      enabled,
   })
}

export function useSniff(hid: string) {
   const queryClient = useQueryClient()
   return useMutation({
      mutationFn: async (memberId: string) => (await api.post<DeliveryResult>(`/households/${hid}/sniff`, { memberId })).data,
      // Expired devices were removed on the server; statuses may have changed.
      onSettled: () => void queryClient.invalidateQueries({ queryKey: targetsKey(hid) }),
   })
}
