import { useEffect, useMemo, useState } from 'react'
import { isAxiosError } from 'axios'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import type { Household, Member } from '@/features/households/householdsApi'
import { EnableThisDevice } from '@/features/push/EnableThisDevice'
import { deliveryText } from '@/features/push/format'
import { useThisDeviceOn } from '@/features/push/pushApi'
import { avatarSrc, initials } from '@/lib/member'
import { cn } from '@/lib/utils'
import { STATUS_TEXT, useSniff, useSniffTargets } from './sniffApi'

/** The current time, ticking every second until `until` has passed (for the countdown). */
function useClock(until: number) {
   const [now, setNow] = useState(() => Date.now())
   useEffect(() => {
      const tick = () => setNow(Date.now())
      const id = setInterval(() => {
         tick()
         if (Date.now() >= until) clearInterval(id)
      }, 1000)
      tick()
      return () => clearInterval(id)
   }, [until])
   return now
}

/**
 * Board → Anschnuffeln: pick someone, press the button, their devices get "… hat dich
 * angeschnuffelt". `preselect` = the sender of a sniff that was tapped (sniff back); the Board
 * keys the panel by it, so a new tapped sniff picks its sender again.
 */
export function SniffPanel({ household, members, preselect }: { household: Household; members: Member[]; preselect: string | null }) {
   const targets = useSniffTargets(household.id)
   const sniff = useSniff(household.id)
   const thisDevice = useThisDeviceOn()
   const [picked, setPicked] = useState<string | null>(preselect)
   const [result, setResult] = useState<string>('')
   // Until when each person can't be sniffed again (the server says how long after a reload).
   const [sentAt, setSentAt] = useState<Record<string, number>>({})
   const serverUntil = useMemo(
      () => Object.fromEntries((targets.data?.members ?? []).map((m) => [m.memberId, targets.dataUpdatedAt + m.cooldownSeconds * 1000])),
      [targets.data, targets.dataUpdatedAt],
   )
   const untilOf = (id: string) => Math.max(serverUntil[id] ?? 0, sentAt[id] ?? 0)
   const now = useClock(Math.max(0, ...Object.values(serverUntil), ...Object.values(sentAt)))

   const statusOf = new Map((targets.data?.members ?? []).map((m) => [m.memberId, m.status]))
   const target = members.find((m) => m.id === picked)
   const ready = target && statusOf.get(target.id) === 'ready'
   const wait = target ? Math.max(0, Math.ceil((untilOf(target.id) - now) / 1000)) : 0

   const send = () => {
      if (!target) return
      sniff.mutate(target.id, {
         onSuccess: (r) => {
            const text = r.sent ? `${target.isMe ? 'You' : target.fname}: ${deliveryText(r)}` : deliveryText(r)
            setResult(text)
            if (r.sent) {
               toast.success(`${target.isMe ? 'You were' : `${target.fname} was`} sniffed 🐼`, { description: deliveryText(r) })
               setSentAt((s) => ({ ...s, [target.id]: Date.now() + 30_000 }))
            } else toast.error(text)
         },
         onError: (e) => {
            const message = apiError(e).message
            setResult(message)
            toast.error(message)
            const retry = isAxiosError(e) && e.response?.status === 429 ? Number(e.response.headers['retry-after']) : 0
            if (retry > 0) setSentAt((s) => ({ ...s, [target.id]: Date.now() + retry * 1000 }))
         },
      })
   }

   if (targets.isPending) return <div className='h-48 animate-pulse rounded-2xl bg-muted' aria-busy='true' aria-label='Loading' />
   if (targets.isError) {
      return (
         <p className='text-sm text-muted-foreground'>
            {apiError(targets.error).message}{' '}
            <Button variant='link' className='h-auto p-0' onClick={() => void targets.refetch()}>
               Try again
            </Button>
         </p>
      )
   }

   return (
      <div className='space-y-6'>
         {!thisDevice.isPending && !thisDevice.on && (
            <section className='space-y-2 rounded-2xl border bg-card p-4' aria-labelledby='sniff-device'>
               <h2 id='sniff-device' className='text-sm font-semibold'>
                  Get sniffed on this device
               </h2>
               <EnableThisDevice />
            </section>
         )}

         <fieldset className='space-y-3'>
            <legend className='mb-3 text-sm font-semibold'>Who do you want to sniff?</legend>
            <div className='grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-3'>
               {members.map((m) => {
                  const status = statusOf.get(m.id) ?? 'no-account'
                  const disabled = status !== 'ready' || !targets.data.configured
                  return (
                     <label
                        key={m.id}
                        className={cn(
                           'flex items-center gap-3 rounded-xl border bg-card p-3 transition-colors',
                           disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-accent',
                           'has-checked:border-primary has-checked:ring-2 has-checked:ring-primary/30 has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
                        )}
                     >
                        <input
                           type='radio'
                           name='sniff-target'
                           className='sr-only'
                           value={m.id}
                           checked={picked === m.id}
                           disabled={disabled}
                           onChange={() => setPicked(m.id)}
                           aria-describedby={`sniff-status-${m.id}`}
                        />
                        <Avatar className='size-10' aria-hidden>
                           <AvatarImage src={avatarSrc(m)} alt='' />
                           <AvatarFallback className='bg-muted text-xs font-semibold'>{initials(m)}</AvatarFallback>
                        </Avatar>
                        <span className='min-w-0'>
                           <span className={cn('block truncate text-sm font-medium', disabled && 'text-muted-foreground')}>
                              {m.fname}
                              {m.isMe && ' (you)'}
                           </span>
                           <span id={`sniff-status-${m.id}`} className='block text-xs text-muted-foreground'>
                              {STATUS_TEXT[status]}
                           </span>
                        </span>
                     </label>
                  )
               })}
            </div>
         </fieldset>

         <div className='flex flex-wrap items-center gap-3'>
            <Button size='lg' disabled={!ready || wait > 0 || sniff.isPending || !targets.data.configured} onClick={send}>
               <span aria-hidden>🐼</span>
               {wait > 0 ? `Anschnuffeln (again in ${wait} s)` : 'Anschnuffeln'}
            </Button>
            {!targets.data.configured ? (
               <span className='text-sm text-muted-foreground'>Push notifications aren’t set up on this server.</span>
            ) : !target ? (
               <span className='text-sm text-muted-foreground'>Pick someone first.</span>
            ) : null}
         </div>
         {/* The toast announces it; this keeps the last answer visible. */}
         {result && <p className='text-sm text-muted-foreground'>{result}</p>}
      </div>
   )
}
