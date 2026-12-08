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
