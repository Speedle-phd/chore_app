import { Monitor, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useMe } from '@/features/auth/authApi'
import { describeDevice, isMobile } from '@/lib/userAgent'
import { EnableThisDevice } from './EnableThisDevice'
import { deliveryText } from './format'
import { usePushDevices, useRemoveDevice, useSetNotifications, useTestPush, useThisDeviceEndpoint } from './pushApi'

/** Account → Notifications: this device, my devices, a test, and what I want to receive. */
export function NotificationsSection() {
   const me = useMe()
   const devices = usePushDevices()
   const thisEndpoint = useThisDeviceEndpoint().data
   const remove = useRemoveDevice()
   const test = useTestPush()
   const setNotifications = useSetNotifications()
   const list = [...(devices.data ?? [])].sort((a, b) => Number(b.endpoint === thisEndpoint) - Number(a.endpoint === thisEndpoint))
   const sniff = me.data?.notifications.sniff ?? true

   return (
      <div className='space-y-5'>
         <EnableThisDevice />

         {devices.isError ? (
            <p className='text-sm text-muted-foreground'>
               {apiError(devices.error).message}{' '}
               <Button variant='link' className='h-auto p-0' onClick={() => void devices.refetch()}>
                  Try again
               </Button>
            </p>
         ) : list.length > 0 ? (
            <div className='space-y-3'>
               <ul className='divide-y rounded-xl border' aria-label='Devices with notifications'>
                  {list.map((d) => {
                     const Icon = isMobile(d.userAgent) ? Smartphone : Monitor
                     const name = describeDevice(d.userAgent)
                     return (
                        <li key={d.id} className='flex items-center gap-3 px-3 py-3'>
                           <Icon className='size-5 shrink-0 text-muted-foreground' aria-hidden />
                           <span className='min-w-0 flex-1'>
                              <span className='flex items-center gap-2 text-sm font-medium'>
                                 <span className='truncate'>{name}</span>
                                 {d.endpoint === thisEndpoint && (
                                    <span className='shrink-0 rounded-full bg-primary/15 px-1.5 text-[0.65rem] font-medium text-primary'>This device</span>
                                 )}
                              </span>
                              <span className='block text-xs text-muted-foreground'>
                                 Since {new Date(d.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                                 {d.lastSuccessAt && ` · last notification ${new Date(d.lastSuccessAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                              </span>
                           </span>
                           <Button
                              size='sm'
                              variant='ghost'
                              className='text-muted-foreground hover:text-destructive'
                              aria-label={`Remove ${name}`}
                              disabled={remove.isPending}
                              onClick={() =>
                                 remove.mutate(d, {
                                    onSuccess: () => toast.success('Device removed'),
                                    onError: (e) => toast.error(apiError(e).message),
                                 })
                              }
                           >
                              Remove
                           </Button>
                        </li>
                     )
                  })}
               </ul>
               <Button
                  variant='outline'
                  disabled={test.isPending}
                  onClick={() =>
                     test.mutate(undefined, {
                        onSuccess: (result) => (result.sent ? toast.success(deliveryText(result)) : toast.error(deliveryText(result))),
                        onError: (e) => toast.error(apiError(e).message),
                     })
                  }
               >
                  Send test notification
               </Button>
            </div>
         ) : null}

         <label className='flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-data-disabled:cursor-default'>
            <Checkbox
               className='mt-0.5'
               checked={sniff}
               disabled={!me.data || setNotifications.isPending}
               onCheckedChange={(on) =>
                  setNotifications.mutate(
                     { sniff: on },
                     {
                        onSuccess: () => toast.success(`Anschnuffeln ${on ? 'on' : 'off'}`),
                        onError: (e) => toast.error(apiError(e).message),
                     },
                  )
               }
            />
            <span className='text-sm'>
               <span className='block font-medium'>Anschnuffeln</span>
               <span className='block text-muted-foreground'>People in your households can send you a playful nudge (Board → Anschnuffeln).</span>
            </span>
         </label>
      </div>
   )
}
