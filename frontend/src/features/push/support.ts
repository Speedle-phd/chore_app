/**
 * Can this browser receive push notifications here, and if not, what can the person do?
 * - `ready`: service worker + Push API available
 * - `ios-install`: iPhone/iPad in a Safari tab; push only works from the Home Screen app (iOS 16.4+)
 * - `dev`: the dev server runs without the service worker (vite.config.ts devOptions)
 * - `unsupported`: this browser can't do Web Push
 */
export type PushSupport = 'ready' | 'ios-install' | 'dev' | 'unsupported'

export function pushSupport(env: { userAgent: string; touch: boolean; standalone: boolean; hasServiceWorker: boolean; hasPushManager: boolean; dev: boolean }): PushSupport {
   // iPads report a Mac user agent; a Mac with a touch screen is one.
   const ios = /iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.touch)
   if (ios && !env.standalone) return 'ios-install'
   if (env.dev) return 'dev'
   return env.hasServiceWorker && env.hasPushManager ? 'ready' : 'unsupported'
}

/** The current browser's support. */
export function browserPushSupport(): PushSupport {
   return pushSupport({
      userAgent: navigator.userAgent,
      touch: navigator.maxTouchPoints > 1,
      standalone: window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
      hasServiceWorker: 'serviceWorker' in navigator,
      hasPushManager: 'PushManager' in window,
      dev: import.meta.env.DEV,
   })
}

/** The server's VAPID public key (base64url) as the bytes `pushManager.subscribe` wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
   const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
   const raw = atob(base64)
   const bytes = new Uint8Array(new ArrayBuffer(raw.length))
   for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
   return bytes
}
