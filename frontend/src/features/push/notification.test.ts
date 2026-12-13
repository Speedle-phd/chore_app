import { describe, expect, it } from 'vitest'
import { appPath, readPushMessage } from './notification'

const ORIGIN = 'https://hearth.example'
const json = (value: unknown) => ({ json: () => value, text: () => JSON.stringify(value) })
const plain = (value: string) => ({
   json: () => {
      throw new SyntaxError('not JSON')
   },
   text: () => value,
})

describe('appPath', () => {
   it.each([
      ['/board?tab=sniff&household=h1&from=m1', '/board?tab=sniff&household=h1&from=m1'],
      ['/account#devices', '/account#devices'],
      [`${ORIGIN}/chores`, '/chores'],
   ])('keeps the app page %s', (url, expected) => {
      expect(appPath(url, ORIGIN)).toBe(expected)
   })

   it.each(['//evil.example/x', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', 'https://evil.example/', 'javascript:alert(1)', 'http://hearth.example/x'])(
      'sends %j to the start page',
      (url) => {
         expect(appPath(url, ORIGIN)).toBe('/')
      },
   )

   it('anything but text is the start page', () => {
      expect(appPath(undefined, ORIGIN)).toBe('/')
      expect(appPath(42, ORIGIN)).toBe('/')
   })
})

describe('readPushMessage', () => {
   it('reads what the server sends', () => {
      expect(readPushMessage(json({ title: 'Ben', body: 'Hi', url: '/board', tag: 'sniff-1' }), ORIGIN)).toEqual({ title: 'Ben', body: 'Hi', url: '/board', tag: 'sniff-1', renotify: false })
      expect(readPushMessage(json({ title: 'Ada', body: 'Hi', url: '/board?tab=chat', tag: 'chat-1', renotify: true }), ORIGIN).renotify).toBe(true)
      expect(readPushMessage(json({ title: 'Ada', tag: 'chat-1', renotify: 'yes' }), ORIGIN).renotify).toBe(false)
   })

   it('still shows a notification for an empty, partial or non-JSON push', () => {
      const fallback = { title: 'Hearth', body: '', url: '/', tag: 'hearth', renotify: false }
      expect(readPushMessage(null, ORIGIN)).toEqual(fallback)
      expect(readPushMessage(json(null), ORIGIN)).toEqual(fallback)
      expect(readPushMessage(json('just text'), ORIGIN)).toEqual(fallback)
      expect(readPushMessage(json({ body: 'Hi', url: 'https://evil.example' }), ORIGIN)).toEqual({ ...fallback, body: 'Hi' })
      expect(readPushMessage(plain('Plain text'), ORIGIN)).toEqual({ ...fallback, body: 'Plain text' })
   })
})
