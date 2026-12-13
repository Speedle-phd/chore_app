import webpush, { WebPushError } from 'web-push'
import type { Env } from '../config/env'

/**
 * What the service worker shows (`src/sw.ts` on the client): small, encrypted end to end by Web Push.
 * `renotify`: alert again when it replaces a notification with the same tag (silent otherwise).
 */
export type PushMessage = { title: string; body: string; url: string; tag: string; renotify?: boolean }
export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } }
/**
 * - `gone`: the push service says the subscription no longer exists (404/410): deleted at once
 * - `failed`: the push service refused this subscription (another 4xx, e.g. a wrong key): counts
 *   towards dropping it
 * - `unavailable`: network error, timeout, rate limit (429) or server error (5xx): trouble on the
 *   push service's or our side, not the device's, so it never counts against the device
 */
export type PushResult = 'sent' | 'gone' | 'failed' | 'unavailable'
export type SendPush = (target: PushTarget, message: PushMessage, options: { ttlSeconds: number; topic?: string }) => Promise<PushResult>

/** Seconds a push service may take to answer before the attempt counts as failed. App choice. */
const TIMEOUT_MS = 10_000

/** The real sender (tests pass a fake through `AppDeps.sendPush`). */
export function createPushSender(vapid: NonNullable<Env['vapid']>, log: (message: string) => void = console.warn): SendPush {
   return async (target, message, options) => {
      try {
         await webpush.sendNotification(target, JSON.stringify(message), {
            vapidDetails: vapid,
            TTL: options.ttlSeconds,
            // web-push defaults to "normal", which Android may hold back while the phone sleeps (Doze)
            // until it wakes. Every Hearth push shows a notification, so "high" is allowed. App choice.
            urgency: 'high',
            timeout: TIMEOUT_MS,
            ...(options.topic ? { topic: options.topic } : {}),
         })
         return 'sent'
      } catch (error) {
         if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) return 'gone'
         // The endpoint names the device's push token: log only the push service's host.
         const status = error instanceof WebPushError ? `HTTP ${error.statusCode}` : (error as Error).message
         log(`push to ${new URL(target.endpoint).host} failed: ${status}`)
         const refused = error instanceof WebPushError && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 429
         return refused ? 'failed' : 'unavailable'
      }
   }
}
