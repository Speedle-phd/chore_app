/**
 * Web Push rules that don't need I/O.
 *
 * The browser hands us its subscription's endpoint and the server POSTs to it, so an endpoint is
 * a URL the client chose: only the browsers' push services are accepted (never an internal
 * address). Hosts as seen from Chrome/Edge-Chromium (FCM), Firefox (Mozilla autopush), Edge
 * legacy/Windows (WNS) and Safari/iOS (Apple). App choice; extend when a browser is refused.
 */
const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'] as const

/** An https URL on one of the push services (the host itself or a subdomain of it). */
export function isPushEndpoint(endpoint: string): boolean {
   let url: URL
   try {
      url = new URL(endpoint)
   } catch {
      return false
   }
   if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
   const host = url.hostname.toLowerCase()
   return PUSH_SERVICE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
}

/** Send attempts in a row that may fail (other than "gone") before a subscription is dropped. App choice. */
export const MAX_PUSH_FAILURES = 5

/**
 * Devices per account. A new one beyond this replaces the least recently active, so made-up
 * endpoints can't multiply every send. App choice: phones, tablets and a few browsers fit.
 */
export const MAX_PUSH_DEVICES = 10
