import { describe, expect, it } from 'vitest'
import { keyBytes, pushSupport } from './support'

const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Edg/140', touch: false, standalone: false, hasServiceWorker: true, hasPushManager: true, dev: false }
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'

describe('pushSupport', () => {
   it('desktop browsers with the Push API are ready', () => {
      expect(pushSupport(desktop)).toBe('ready')
   })
   it('iPhones need the Home Screen app first, then work', () => {
      expect(pushSupport({ ...desktop, userAgent: iphone })).toBe('ios-install')
      expect(pushSupport({ ...desktop, userAgent: iphone, standalone: true })).toBe('ready')
   })
   it('iPads (Mac user agent with touch) count as iOS; a Mac stays a Mac', () => {
      const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15'
      expect(pushSupport({ ...desktop, userAgent: mac, touch: true })).toBe('ios-install')
      expect(pushSupport({ ...desktop, userAgent: mac })).toBe('ready')
   })
   it('the dev server has no service worker', () => {
      expect(pushSupport({ ...desktop, dev: true })).toBe('dev')
   })
   it('browsers without the Push API', () => {
      expect(pushSupport({ ...desktop, hasPushManager: false })).toBe('unsupported')
   })
})

it('keyBytes decodes base64url (RFC 4648 §5) with or without padding', () => {
   // "hi?" → base64 "aGk/" → base64url "aGk_"
   expect([...keyBytes('aGk_')]).toEqual([104, 105, 63])
   // "h" → "aA==" (padding stripped in base64url)
   expect([...keyBytes('aA')]).toEqual([104])
})
