/** Server: backend/src/domain/notify.ts `NOTIFICATION_KINDS`. */
export type NotificationKind = 'sniff' | 'shopping' | 'turns' | 'daily' | 'chat' | 'board' | 'money' | 'emailDigest'

/** The switches on Account → Notifications, in this order; `emailDigest` is by e-mail, the rest push. */
export const NOTIFICATION_SWITCHES: { kind: NotificationKind; label: string; description: string }[] = [
   { kind: 'turns', label: 'Your turn', description: 'When a chore becomes yours: a new one, someone adds you, or taking turns comes round to you.' },
   { kind: 'shopping', label: 'Shopping lists', description: 'When someone adds things to a list: one notification per person and list, two minutes after they start.' },
   { kind: 'chat', label: 'Chat', description: 'New messages in the household chat, about a minute after they start; nothing for what you’ve already read.' },
   { kind: 'board', label: 'Board', description: 'When someone posts a note or starts a poll on the board.' },
   { kind: 'money', label: 'Money', description: 'When someone adds an expense you’re part of, with your share.' },
   { kind: 'daily', label: 'Morning summary', description: 'Around 8:00: your chores for today, overdue ones and today’s reminders. Nothing due, no notification.' },
   { kind: 'sniff', label: 'Anschnuffeln', description: 'People in your households can send you a playful nudge (Board → Anschnuffeln).' },
]
export const EMAIL_SWITCH = {
   kind: 'emailDigest',
   label: 'Reminder e-mails',
   description: 'One e-mail around 8:00 on days something you asked to be reminded of is due (set reminders on calendar entries).',
} as const

/** What the server says after sending (backend `DeliveryResult`). */
export type DeliveryResult = { sent: number; expired: number; failed: number }

/** "Sent to 2 devices", or why nothing arrived. */
export function deliveryText(result: DeliveryResult) {
   const devices = (n: number) => `${n} device${n === 1 ? '' : 's'}`
   const parts: string[] = []
   if (result.sent) parts.push(`Sent to ${devices(result.sent)}.`)
   if (result.expired) parts.push(`${devices(result.expired)} had expired and ${result.expired === 1 ? 'was' : 'were'} removed.`)
   if (result.failed) parts.push(`${devices(result.failed)} couldn’t be reached; try again later.`)
   return parts.join(' ') || 'No devices to send to.'
}
