import { describe, expect, it } from 'vitest'
import { repairStep, sameKey } from './keepSubscribed'

const live = { endpoint: 'https://push.example/a', keyMatches: true }
const base = { permission: 'granted' as NotificationPermission, wantedFor: 'me', resent: null, me: 'me', subscription: live, serverEndpoints: [live.endpoint] }

describe('repairing this device’s notifications on start', () => {
   it('leaves a working device alone', () => {
      expect(repairStep(base)).toBe('none')
   })

   it('subscribes again when the browser lost the subscription', () => {
      expect(repairStep({ ...base, subscription: null })).toBe('subscribe')
   })

   it('sends it again when the server no longer has it', () => {
      expect(repairStep({ ...base, serverEndpoints: [] })).toBe('send')
      // The browser already replaced it: the new one goes to the server as it is.
      expect(repairStep({ ...base, serverEndpoints: ['https://push.example/old'] })).toBe('send')
   })

   it('replaces it only when it was sent again and is gone once more, or has an old server key', () => {
      expect(repairStep({ ...base, serverEndpoints: [], resent: live.endpoint })).toBe('renew')
      expect(repairStep({ ...base, serverEndpoints: [], resent: 'https://push.example/other' })).toBe('send')
      expect(repairStep({ ...base, subscription: { ...live, keyMatches: false } })).toBe('renew')
      expect(repairStep({ ...base, resent: live.endpoint })).toBe('none') // sent again and it's there
   })

   it('an unknown server key is no reason to replace it (it would happen on every start)', () => {
      expect(repairStep({ ...base, subscription: { ...live, keyMatches: null } })).toBe('none')
      expect(repairStep({ ...base, subscription: { ...live, keyMatches: null }, serverEndpoints: [] })).toBe('send')
   })

   it('never switches notifications on by itself', () => {
      for (const permission of ['default', 'denied'] as const) expect(repairStep({ ...base, permission, subscription: null })).toBe('none')
      // Switched off here or signed out: nothing remembered.
      expect(repairStep({ ...base, wantedFor: null, subscription: null })).toBe('none')
      expect(repairStep({ ...base, wantedFor: null, serverEndpoints: [] })).toBe('none')
      // Another account signed in on this browser.
      expect(repairStep({ ...base, wantedFor: 'someone else', subscription: null })).toBe('none')
   })

   it('remembers a device switched on before this existed', () => {
      expect(repairStep({ ...base, wantedFor: null })).toBe('adopt')
   })
})

describe('server key comparison', () => {
   it('compares byte by byte', () => {
      const key = new Uint8Array([1, 2, 3])
      expect(sameKey(new Uint8Array([1, 2, 3]).buffer, key)).toBe(true)
      expect(sameKey(new Uint8Array([1, 2, 4]).buffer, key)).toBe(false)
      expect(sameKey(new Uint8Array([1, 2]).buffer, key)).toBe(false)
      expect(sameKey(null, key)).toBeNull() // the browser doesn't say
   })
})
