import { useEffect } from 'react'
import { toast } from 'sonner'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** Checks for a new deploy this often while the app stays open (installed apps rarely reload). */
const CHECK_EVERY_MS = 60 * 60 * 1000
/**
 * Coming back to the app checks too (a suspended app's timers don't run), but not more often
 * than this. App choice.
 */
const RESUME_CHECK_GAP_MS = 10 * 60 * 1000
/** "Reload" that hasn't reloaded by then gets a hint. App choice. */
const RELOAD_HINT_AFTER_MS = 15_000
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
         let lastCheck = Date.now()
         const check = () => {
            if (!navigator.onLine || registration.installing) return
            lastCheck = Date.now()
            registration.update().catch((error: unknown) => console.warn('Checking for a new version failed', error))
         }
         setInterval(check, CHECK_EVERY_MS)
         document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && Date.now() - lastCheck > RESUME_CHECK_GAP_MS) check()
         })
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
         action: {
            label: 'Reload',
            onClick: (event) => {
               // Without this sonner removes the toast after the click, taking the "Updating…" toast (same id) with it.
               event.preventDefault()
               void reload(updateServiceWorker)
            },
         },
      })
   }, [needRefresh, updateServiceWorker])

   return null
}

/** The toast turns into a progress message while the newest version is fetched (or says why nothing happens). */
async function reload(updateServiceWorker: (reloadPage: boolean) => Promise<void>) {
   const failed = () => toast.error('The new version didn’t start. Close Hearth completely and open it again.', { id: TOAST_ID, duration: Infinity })
   toast.loading('Updating Hearth…', { id: TOAST_ID, duration: Infinity })
   // The page reloads before this fires when all goes well.
   const hint = setTimeout(failed, RELOAD_HINT_AFTER_MS)
   await applyNewestVersion(updateServiceWorker).catch((error: unknown) => {
      console.warn('Starting the new version failed', error)
      clearTimeout(hint)
      failed()
   })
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
