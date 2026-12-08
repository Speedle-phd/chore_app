import { BellRing, CheckCircle2, Info } from 'lucide-react'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { PermissionDeniedError, useEnableThisDevice, usePushKey, useThisDeviceOn } from './pushApi'
import { browserPushSupport } from './support'

const Note = ({ children }: { children: React.ReactNode }) => (
   <p className='flex gap-2 rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground'>
      <Info className='mt-0.5 size-4 shrink-0' aria-hidden />
      <span>{children}</span>
   </p>
)

/**
 * "Turn on notifications on this device", or why it can't be done here. The browser asks for
 * permission only from the button, never by itself.
 */
export function EnableThisDevice() {
   const support = browserPushSupport()
   const key = usePushKey()
   const device = useThisDeviceOn()
   const enable = useEnableThisDevice()

   if (support === 'ios-install') {
      return <Note>On iPhone and iPad, notifications only work in the Hearth app: tap Share → “Add to Home Screen”, open Hearth from there and turn them on (iOS 16.4 or later).</Note>
   }
   if (support === 'dev') return <Note>Notifications need the built app; the development server runs without a service worker.</Note>
   if (support === 'unsupported') return <Note>This browser can’t receive push notifications.</Note>
   if (key.isPending || device.isPending) return <div className='h-10 animate-pulse rounded-xl bg-muted' aria-busy='true' aria-label='Loading notification settings' />
   if (key.isError) return <Note>{apiError(key.error).message}</Note>
   if (!key.data) return <Note>Push notifications aren’t set up on this server.</Note>
   if (device.on) {
      return (
         <p className='flex items-center gap-2 text-sm'>
            <CheckCircle2 className='size-4 text-primary' aria-hidden />
            Notifications are on for this device.
         </p>
      )
   }
   const blocked = Notification.permission === 'denied'
   return (
      <div className='space-y-2'>
         <Button
            disabled={enable.isPending || blocked}
            onClick={() =>
               enable.mutate(key.data ?? '', {
                  onSuccess: () => toast.success('Notifications are on for this device'),
                  onError: (e) => toast.error(e instanceof PermissionDeniedError ? e.message : apiError(e).message),
               })
            }
         >
            <BellRing aria-hidden />
            Turn on notifications on this device
         </Button>
         {blocked && <p className='text-sm text-muted-foreground'>Notifications are blocked for Hearth in this browser. Allow them in the site settings (the icon left of the address), then reload.</p>}
      </div>
   )
}
