import { useEffect } from 'react'
import { toast } from 'sonner'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** Checks for a new deploy this often while the app stays open (installed apps rarely reload). */
const CHECK_EVERY_MS = 60 * 60 * 1000
const TOAST_ID = 'app-update'

/**
 * Registers the service worker and offers a new version when one is ready. Nothing switches
 * on its own: the new version starts when the person chooses "Reload" (or on the next launch).
 */
export function UpdatePrompt() {
   const {
      needRefresh: [needRefresh],
      updateServiceWorker,
   } = useRegisterSW({
      onRegisteredSW(_url, registration) {
         if (!registration) return
         setInterval(() => {
            if (navigator.onLine && !registration.installing) void registration.update()
         }, CHECK_EVERY_MS)
      },
      onRegisterError(error) {
         console.error('Service worker registration failed', error)
      },
   })

   useEffect(() => {
      if (!needRefresh) return
      toast('A new version of Hearth is ready.', {
         id: TOAST_ID,
         duration: Infinity,
         action: { label: 'Reload', onClick: () => void updateServiceWorker(true) },
      })
   }, [needRefresh, updateServiceWorker])

   return null
}
