import { describe, expect, it } from 'vitest'
import { isPushEndpoint } from './push'
import { cooldownLeft, sniffMessage, sniffStatus, sniffTopic } from './sniff'

describe('sniffStatus', () => {
   it.each([
      [{ hasAccount: false, muted: false, devices: 0 }, 'no-account'],
      [{ hasAccount: true, muted: true, devices: 2 }, 'muted'],
      [{ hasAccount: true, muted: true, devices: 0 }, 'muted'],
      [{ hasAccount: true, muted: false, devices: 0 }, 'no-devices'],
      [{ hasAccount: true, muted: false, devices: 1 }, 'ready'],
   ] as const)('%o → %s', (target, status) => {
      expect(sniffStatus(target)).toBe(status)
   })
})

describe('cooldownLeft', () => {
   it('is 0 without an earlier sniff and after 30 s', () => {
      expect(cooldownLeft(undefined, 1_000)).toBe(0)
      expect(cooldownLeft(0, 30_000)).toBe(0)
   })
   it('rounds the rest up to whole seconds', () => {
      expect(cooldownLeft(0, 0)).toBe(30)
      expect(cooldownLeft(0, 29_001)).toBe(1)
      expect(cooldownLeft(0, 10_500)).toBe(20)
   })
})

describe('sniffMessage', () => {
   it('names the household only when given', () => {
      expect(sniffMessage({ from: 'Ada', householdName: null })).toEqual({ title: 'Ada hat dich angeschnuffelt 🐼', body: 'Tippe, um zurückzuschnuffeln.' })
      expect(sniffMessage({ from: 'Ada', householdName: 'WG Sonnenallee' }).body).toBe('WG Sonnenallee')
   })
})

it('sniffTopic fits the Web Push Topic header (≤ 32 URL-safe base64 characters)', () => {
   expect(sniffTopic('65f1c2a9e4b0a1b2c3d4e5f6')).toMatch(/^[A-Za-z0-9_-]{1,32}$/)
})

describe('isPushEndpoint', () => {
   it.each([
      'https://fcm.googleapis.com/fcm/send/abc:def',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
      'https://web.push.apple.com/QGx',
   ])('accepts %s', (url) => {
      expect(isPushEndpoint(url)).toBe(true)
   })
   it.each([
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://mailer:8000/send',
      'https://127.0.0.1/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evilfcm.googleapis.com.example/x',
      'https://notpush.apple.com.example/x',
      'https://user:pw@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'not a url',
   ])('refuses %s', (url) => {
      expect(isPushEndpoint(url)).toBe(false)
   })
})
