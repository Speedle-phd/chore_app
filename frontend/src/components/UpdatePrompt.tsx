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
         action: { label: 'Reload', onClick: () => void applyNewestVersion(updateServiceWorker) },
      })
   }, [needRefresh, updateServiceWorker])

   return null
}

/**
 * Starts the newest deployed version, not just the one found earlier: an installed app can sit in
 * the background for days while more deploys land, and starting the older waiting version would
 * only bring this message back right after the reload.
 */
async function applyNewestVersion(updateServiceWorker: (reloadPage: boolean) => Promise<void>) {
   const registration = await navigator.serviceWorker.getRegistration()
   if (registration && navigator.onLine) {
      // Offline or the server not answering: the version already waiting is started instead.
      await registration.update().catch((error: unknown) => console.warn('Checking for a newer version failed', error))
      await settled(registration.installing)
   }
   await updateServiceWorker(true)
}

/** Resolves once the worker is no longer installing (installed, or replaced/failed). */
function settled(worker: ServiceWorker | null) {
   return new Promise<void>((resolve) => {
      if (!worker) return resolve()
      const check = () => {
         if (worker.state === 'installing') return
         worker.removeEventListener('statechange', check)
         resolve()
      }
      worker.addEventListener('statechange', check)
      check()
   })
}
