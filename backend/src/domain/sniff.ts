/**
 * "Anschnuffeln": a playful push to a household member (Board → Anschnuffeln). Rules agreed with
 * the user (docs/plans/holidays-packing-pwa.md, phase 5 as agreed): German name and text, at most
 * once per 30 s per sender → recipient, expires after an hour, newer replaces older on the device.
 */

/** Per sender → recipient. */
export const SNIFF_COOLDOWN_MS = 30_000
/** A phone switched on the next morning shouldn't show yesterday's sniffs. */
export const SNIFF_TTL_SECONDS = 60 * 60

export type SniffStatus = 'ready' | 'no-account' | 'muted' | 'no-devices'

/** Whether someone can be sniffed, else why not (shown next to their name). */
export function sniffStatus(target: { hasAccount: boolean; muted: boolean; devices: number }): SniffStatus {
   if (!target.hasAccount) return 'no-account'
   if (target.muted) return 'muted'
   return target.devices > 0 ? 'ready' : 'no-devices'
}

/** Seconds until this sender may sniff this person again (0 = now). */
export function cooldownLeft(lastSniffAt: number | undefined, now: number): number {
   if (lastSniffAt === undefined) return 0
   return Math.max(0, Math.ceil((lastSniffAt + SNIFF_COOLDOWN_MS - now) / 1000))
}

/**
 * The notification. The household is named when the recipient has several, so a sniff from
 * another household isn't confusing.
 */
export function sniffMessage(input: { from: string; householdName: string | null }) {
   return {
      title: `${input.from} hat dich angeschnuffelt 🐼`,
      body: input.householdName ?? 'Tippe, um zurückzuschnuffeln.',
   }
}

/**
 * Web Push `Topic`: a newer message with the same topic replaces one still waiting on the push
 * service. At most 32 characters from the URL-safe base64 alphabet: "sniff-" + a 24-hex id fits.
 */
export const sniffTopic = (fromMemberId: string) => `sniff-${fromMemberId}`
