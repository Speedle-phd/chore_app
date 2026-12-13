import { Monitor, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useMe } from '@/features/auth/authApi'
import { describeDevice, isMobile } from '@/lib/userAgent'
import { EnableThisDevice } from './EnableThisDevice'
import { deliveryText, EMAIL_SWITCH, NOTIFICATION_SWITCHES, type NotificationKind } from './format'
import { usePushDevices, useRemoveDevice, useSetNotifications, useTestPush, useThisDeviceEndpoint } from './pushApi'

/** Account → Notifications: this device, my devices, a test, and what I want to receive. */
export function NotificationsSection() {
   const devices = usePushDevices()
   const thisEndpoint = useThisDeviceEndpoint().data
   const remove = useRemoveDevice()
   const test = useTestPush()
   const list = [...(devices.data ?? [])].sort((a, b) => Number(b.endpoint === thisEndpoint) - Number(a.endpoint === thisEndpoint))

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
                                 {d.lastSuccessAt && ` · last sent ${new Date(d.lastSuccessAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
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
               <NotArriving />
            </div>
         ) : null}

         <fieldset className='space-y-2'>
            <legend className='mb-2 text-sm font-medium'>Push notifications</legend>
            <p className='text-sm text-muted-foreground'>On every device above. Never about things you did yourself.</p>
            {NOTIFICATION_SWITCHES.map((s) => (
               <KindSwitch key={s.kind} {...s} />
            ))}
         </fieldset>
         <fieldset className='space-y-2'>
            <legend className='mb-2 text-sm font-medium'>E-mail</legend>
            <KindSwitch {...EMAIL_SWITCH} />
         </fieldset>
      </div>
   )
}

/**
 * Help when notifications are late or missing. "Last sent" only means the push service took it;
 * the rest is up to the phone and its settings (see docs/plans/holidays-packing-pwa.md, Urgency).
 */
function NotArriving() {
   return (
      <details className='rounded-xl border bg-card'>
         <summary className='cursor-pointer rounded-xl p-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50'>
            Notifications late or not arriving?
         </summary>
         <ul className='list-disc space-y-1.5 px-3 pb-3 pl-8 text-sm text-muted-foreground'>
            <li>Open Hearth once on that device: it checks its notification setup and repairs it.</li>
            <li>“Last sent” means the notification left Hearth. If it never shows, check that notifications are allowed for Hearth (and for the browser) in the phone’s settings.</li>
            <li>Android: in the battery settings, set Chrome (or the browser that installed Hearth) to “Unrestricted”, and take it off any “sleeping apps” list.</li>
            <li>iPhone and iPad: open Hearth from its Home Screen icon, and check Focus and Scheduled Summary.</li>
            <li>On a computer, notifications only arrive while Chrome or Edge is running.</li>
         </ul>
      </details>
   )
}

/** One kind on or off (saved at once, for all devices). */
function KindSwitch({ kind, label, description }: { kind: NotificationKind; label: string; description: string }) {
   const me = useMe()
   const setNotifications = useSetNotifications()
   const on = me.data?.notifications[kind] ?? true
   return (
      <label className='flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-data-disabled:cursor-default'>
         <Checkbox
            className='mt-0.5'
            checked={on}
            disabled={!me.data || setNotifications.isPending}
            // Named by the title alone; the description is its hint (read once, not twice).
            aria-labelledby={`notify-${kind}-label`}
            aria-describedby={`notify-${kind}-hint`}
            onCheckedChange={(next) =>
               setNotifications.mutate(
                  { [kind]: next },
                  {
                     onSuccess: () => toast.success(`${label} ${next ? 'on' : 'off'}`),
                     onError: (e) => toast.error(apiError(e).message),
                  },
               )
            }
         />
         <span className='text-sm'>
            <span id={`notify-${kind}-label`} className='block font-medium'>
               {label}
            </span>
            <span id={`notify-${kind}-hint`} className='block text-muted-foreground'>
               {description}
            </span>
         </span>
      </label>
   )
}
