import webpush, { WebPushError } from 'web-push'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPushSender } from './pushSender'

const vapid = { subject: 'mailto:test@example.com', publicKey: 'public', privateKey: 'private' }
const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } }
const message = { title: 'Hi', body: 'There', url: '/', tag: 'test' }

afterEach(() => vi.restoreAllMocks())

describe('push sender', () => {
   it('sends with high urgency, the TTL and the Topic', async () => {
      const send = vi.spyOn(webpush, 'sendNotification').mockResolvedValue({ statusCode: 201, body: '', headers: {} })
      expect(await createPushSender(vapid)(target, message, { ttlSeconds: 3600, topic: 'daily' })).toBe('sent')
      expect(send).toHaveBeenCalledWith(target, JSON.stringify(message), expect.objectContaining({ urgency: 'high', TTL: 3600, topic: 'daily' }))
   })

   it('404/410 is gone, anything else failed', async () => {
      const log = vi.fn()
      const send = vi.spyOn(webpush, 'sendNotification')
      send.mockRejectedValueOnce(new WebPushError('gone', 410, {}, '', target.endpoint))
      expect(await createPushSender(vapid, log)(target, message, { ttlSeconds: 60 })).toBe('gone')
      send.mockRejectedValueOnce(new WebPushError('busy', 503, {}, '', target.endpoint))
      expect(await createPushSender(vapid, log)(target, message, { ttlSeconds: 60 })).toBe('failed')
      expect(log).toHaveBeenCalledWith('push to fcm.googleapis.com failed: HTTP 503')
   })
})
