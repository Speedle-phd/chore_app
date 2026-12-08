import { expect, it } from 'vitest'
import { deliveryText } from './format'

it.each([
   [{ sent: 1, expired: 0, failed: 0 }, 'Sent to 1 device.'],
   [{ sent: 2, expired: 1, failed: 0 }, 'Sent to 2 devices. 1 device had expired and was removed.'],
   [{ sent: 0, expired: 2, failed: 1 }, '2 devices had expired and were removed. 1 device couldn’t be reached; try again later.'],
   [{ sent: 0, expired: 0, failed: 0 }, 'No devices to send to.'],
])('deliveryText(%o)', (result, text) => {
   expect(deliveryText(result)).toBe(text)
})
