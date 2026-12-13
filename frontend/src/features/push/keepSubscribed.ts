/**
 * Keeping this browser's notifications working without a tap: browsers can drop or replace a push
 * subscription without telling the app (iOS after updates, Edge's 30-day channels, Firefox
 * expiry), and the server deletes one the push service reports as gone. On app start the app
 * repairs that, but only for the account this browser switched notifications on for, so turning
 * this device off or signing out is never undone.
 */

/** Which account this browser receives notifications for. Not sensitive: an account id. */
const WANTED_KEY = 'hearth.push.account'
/** The endpoint last sent again because the server didn't have it: if it's missing once more, it's dead. */
const RESENT_KEY = 'hearth.push.resent'

function read(key: string) {
   try {
      return localStorage.getItem(key)
   } catch {
      return null // storage unavailable (private mode): no repair, the switch works as before
   }
}

function write(key: string, value: string | null) {
   try {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
   } catch {
      // Storage unavailable: nothing to remember, nothing to repair.
   }
}

export const wantedFor = () => read(WANTED_KEY)
export const resentEndpoint = () => read(RESENT_KEY)
export const setResentEndpoint = (endpoint: string | null) => write(RESENT_KEY, endpoint)

export function setWantedFor(userId: string | null) {
   write(WANTED_KEY, userId)
   if (!userId) write(RESENT_KEY, null)
}

/**
 * - `adopt`: switched on before this existed (its subscription is on the server): remember it
 * - `subscribe`: the browser lost the subscription: make a new one and send it
 * - `send`: the server no longer has it: send it again (dropped after failures, removed from
 *   another device, or the browser already replaced it with a working one)
 * - `renew`: made with an old server key, or sent again before and gone once more (so the push
 *   service called it dead): replace it. Last resort, as it changes the device's address.
 */
export type RepairStep = 'none' | 'adopt' | 'subscribe' | 'send' | 'renew'

export function repairStep(state: {
   permission: NotificationPermission
   wantedFor: string | null
   resent: string | null
   me: string
   /** `keyMatches` null: the browser doesn't say which server key it was made with. */
   subscription: { endpoint: string; keyMatches: boolean | null } | null
   serverEndpoints: string[]
}): RepairStep {
   const { permission, subscription, serverEndpoints } = state
   if (permission !== 'granted') return 'none'
   if (state.wantedFor === null) return subscription && serverEndpoints.includes(subscription.endpoint) ? 'adopt' : 'none'
   if (state.wantedFor !== state.me) return 'none'
   if (!subscription) return 'subscribe'
   // An unknown key isn't a reason to replace it: that would repeat on every start.
   if (subscription.keyMatches === false) return 'renew'
   if (serverEndpoints.includes(subscription.endpoint)) return 'none'
   // App choice: a device removed from another device's list comes back when it opens Hearth
   // again; turning it off on the device itself is what stops it.
   return state.resent === subscription.endpoint ? 'renew' : 'send'
}

/** Was the subscription made with this server key? null = the browser doesn't say. */
export function sameKey(subscriptionKey: ArrayBuffer | null | undefined, serverKey: Uint8Array): boolean | null {
   if (!subscriptionKey) return null
   const a = new Uint8Array(subscriptionKey)
   return a.length === serverKey.length && a.every((byte, i) => byte === serverKey[i])
}
