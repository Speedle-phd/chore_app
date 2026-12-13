import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app'
import { createSessions, sessionConfig } from '../auth/sessions'
import { loadEnv } from '../config/env'
import { Membership } from '../models/membershipModel'
import { PushSubscription } from '../models/pushSubscriptionModel'
import { DailyPush } from '../models/reminderDigestModel'
import { useTestDatabase } from '../test/db'
import { signedInUser, TEST_PASSWORD } from '../test/users'
import type { PushMessage, PushResult, PushTarget } from './pushSender'

useTestDatabase()

const env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'set-by-useTestDatabase', MAILER_KEY: 'k'.repeat(32), AVATAR_UPLOAD_DIR: 'unused' })
const deps = { sendMail: async () => undefined, isBreached: async () => false, rateLimits: { login: 1000, email: 1000, token: 1000, search: 1000 } }
const H = { 'X-Requested-With': 'fetch' }

/** A fake push service: records what was sent; answers per endpoint (default "sent"). */
const sent: { endpoint: string; message: PushMessage; options: { ttlSeconds: number; topic?: string } }[] = []
const answers = new Map<string, PushResult>()
const sendPush = async (target: PushTarget, message: PushMessage, options: { ttlSeconds: number; topic?: string }) => {
   sent.push({ endpoint: target.endpoint, message, options })
   return answers.get(target.endpoint) ?? 'sent'
}
const app = createApp(env, { ...deps, sendPush })

let device = 0
const subscription = () => ({
   endpoint: `https://fcm.googleapis.com/fcm/send/device-${++device}`,
   keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
})
const as = (cookie: string, on = app) => ({
   get: (url: string) => request(on).get(url).set('Cookie', cookie),
   post: (url: string, body: object = {}) => request(on).post(url).set(H).set('Cookie', cookie).send(body),
   patch: (url: string, body: object) => request(on).patch(url).set(H).set('Cookie', cookie).send(body),
   delete: (url: string) => request(on).delete(url).set(H).set('Cookie', cookie),
})

describe('push devices (Account → Notifications)', () => {
   it('without VAPID keys push is off and says so', async () => {
      const plain = createApp(env, deps)
      const ada = await signedInUser(plain, 'Ada')
      expect((await as(ada.cookie, plain).get('/api/account/push/key')).body).toEqual({ publicKey: null })
      const res = await as(ada.cookie, plain).post('/api/account/push/subscriptions', subscription())
      expect([res.status, res.body.code]).toEqual([503, 'PUSH_NOT_CONFIGURED'])
   })

   it('needs a session and a real push service address', async () => {
      expect((await request(app).get('/api/account/push/subscriptions')).status).toBe(401)
      const ada = await signedInUser(app, 'Ada')
      for (const endpoint of ['http://fcm.googleapis.com/x', 'https://mailer:8000/send', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x']) {
         const res = await as(ada.cookie).post('/api/account/push/subscriptions', { ...subscription(), endpoint })
         expect(res.status, endpoint).toBe(400)
      }
      expect(await PushSubscription.countDocuments({ userId: ada.user._id })).toBe(0)
   })

   it('subscribes, lists, tests and removes only my own devices', async () => {
      const ada = await signedInUser(app, 'Ada')
      const ben = await signedInUser(app, 'Ben')
      const phone = subscription()
      const res = await as(ada.cookie).post('/api/account/push/subscriptions', phone).set('User-Agent', 'Mozilla/5.0 (iPhone) Safari')
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ userAgent: 'Mozilla/5.0 (iPhone) Safari', lastSuccessAt: null })
      const bens = (await as(ben.cookie).post('/api/account/push/subscriptions', subscription())).body.id as string
      // Subscribing the same device again doesn't add a second entry.
      await as(ada.cookie).post('/api/account/push/subscriptions', phone)
      expect((await as(ada.cookie).get('/api/account/push/subscriptions')).body).toHaveLength(1)

      sent.length = 0
      const test = await as(ada.cookie).post('/api/account/push/test')
      expect(test.body).toEqual({ sent: 1, expired: 0, failed: 0 })
      expect(sent.map((s) => s.endpoint)).toEqual([phone.endpoint])
      expect((await as(ada.cookie).get('/api/account/push/subscriptions')).body[0].lastSuccessAt).not.toBeNull()

      expect((await as(ada.cookie).delete(`/api/account/push/subscriptions/${bens}`)).status).toBe(404)
      expect((await as(ada.cookie).delete('/api/account/push/subscriptions/nope')).status).toBe(404)
      expect(await PushSubscription.countDocuments({ userId: ben.user._id })).toBe(1)
      const mine = (await as(ada.cookie).get('/api/account/push/subscriptions')).body[0].id as string
      expect((await as(ada.cookie).delete(`/api/account/push/subscriptions/${mine}`)).status).toBe(204)
      expect(await PushSubscription.countDocuments({ userId: ada.user._id })).toBe(0)
   })

   it('a browser that subscribes under another account moves to it', async () => {
      const ada = await signedInUser(app, 'Ada')
      const ben = await signedInUser(app, 'Ben')
      const shared = subscription()
      await as(ada.cookie).post('/api/account/push/subscriptions', shared)
      await as(ben.cookie).post('/api/account/push/subscriptions', shared)
      expect(await PushSubscription.countDocuments({ endpoint: shared.endpoint })).toBe(1)
      expect((await as(ada.cookie).get('/api/account/push/subscriptions')).body).toEqual([])
      expect((await as(ben.cookie).get('/api/account/push/subscriptions')).body).toHaveLength(1)
   })

   it('drops gone subscriptions at once and failing ones after 5 failures in a row', async () => {
      const ada = await signedInUser(app, 'Ada')
      const gone = subscription()
      const flaky = subscription()
      await as(ada.cookie).post('/api/account/push/subscriptions', gone)
      await as(ada.cookie).post('/api/account/push/subscriptions', flaky)
      answers.set(gone.endpoint, 'gone')
      answers.set(flaky.endpoint, 'failed')
      expect((await as(ada.cookie).post('/api/account/push/test')).body).toEqual({ sent: 0, expired: 1, failed: 1 })
      expect(await PushSubscription.exists({ endpoint: gone.endpoint })).toBeNull()
      for (let i = 2; i <= 4; i++) await as(ada.cookie).post('/api/account/push/test')
      expect((await PushSubscription.findOne({ endpoint: flaky.endpoint }))?.failures).toBe(4)
      await as(ada.cookie).post('/api/account/push/test')
      expect(await PushSubscription.exists({ endpoint: flaky.endpoint })).toBeNull()
   })

   it('an outage (network, 429, 5xx) never costs a device, and doesn’t reset its count either', async () => {
      const ada = await signedInUser(app, 'Ada')
      const device = subscription()
      await as(ada.cookie).post('/api/account/push/subscriptions', device)
      answers.set(device.endpoint, 'failed')
      await as(ada.cookie).post('/api/account/push/test')
      answers.set(device.endpoint, 'unavailable')
      for (let i = 0; i < 8; i++) expect((await as(ada.cookie).post('/api/account/push/test')).body).toEqual({ sent: 0, expired: 0, failed: 1 })
      expect((await PushSubscription.findOne({ endpoint: device.endpoint }))?.failures).toBe(1)
   })

   it('deleting the account deletes its devices and its morning-push days', async () => {
      const ada = await signedInUser(app, 'Ada')
      await as(ada.cookie).post('/api/account/push/subscriptions', subscription())
      await DailyPush.create({ userId: ada.user._id, date: '2026-12-11', status: 'sent', count: 2 })
      expect((await as(ada.cookie).post('/api/account/delete', { password: TEST_PASSWORD })).status).toBe(204)
      expect(await PushSubscription.countDocuments({ userId: ada.user._id })).toBe(0)
      expect(await DailyPush.countDocuments({ userId: ada.user._id })).toBe(0)
   })

   it('keeps at most 10 devices per account, dropping the least recently active', async () => {
      const ada = await signedInUser(app, 'Ada')
      const first = subscription()
      await as(ada.cookie).post('/api/account/push/subscriptions', first)
      const rest = Array.from({ length: 10 }, subscription)
      for (const s of rest) await as(ada.cookie).post('/api/account/push/subscriptions', s)
      const endpoints = (await PushSubscription.find({ userId: ada.user._id }).lean()).map((s) => s.endpoint)
      expect(endpoints).toHaveLength(10)
      expect(endpoints).not.toContain(first.endpoint)
   })

   it('devices go with the session that turned them on', async () => {
      const ada = await signedInUser(app, 'Ada')
      const otherLogin = await request(app).post('/api/auth/login').set(H).send({ email: ada.user.email, password: TEST_PASSWORD })
      const laptop = String(otherLogin.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? ''
      const third = await request(app).post('/api/auth/login').set(H).send({ email: ada.user.email, password: TEST_PASSWORD })
      const tablet = String(third.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? ''
      const [phoneSub, laptopSub, tabletSub] = [subscription(), subscription(), subscription()]
      await as(ada.cookie).post('/api/account/push/subscriptions', phoneSub)
      await as(laptop).post('/api/account/push/subscriptions', laptopSub)
      await as(tablet).post('/api/account/push/subscriptions', tabletSub)
      const left = async () => (await PushSubscription.find({ userId: ada.user._id }).lean()).map((s) => s.endpoint).sort()

      // Removing one signed-in device from the list takes its notifications along.
      const sessions = (await as(ada.cookie).get('/api/auth/sessions')).body as { id: string; current: boolean }[]
      const laptopSession = (await as(laptop).get('/api/auth/sessions')).body.find((s: { current: boolean }) => s.current).id as string
      expect(sessions.some((s) => s.id === laptopSession)).toBe(true)
      expect((await as(ada.cookie).delete(`/api/auth/sessions/${laptopSession}`)).status).toBe(204)
      expect(await left()).toEqual([phoneSub.endpoint, tabletSub.endpoint].sort())

      // "Sign out everywhere else" keeps only this device's.
      expect((await as(ada.cookie).delete('/api/auth/sessions')).status).toBe(200)
      expect(await left()).toEqual([phoneSub.endpoint])
   })

   it('a password reset removes every device', async () => {
      const ada = await signedInUser(app, 'Ada')
      await as(ada.cookie).post('/api/account/push/subscriptions', subscription())
      await PushSubscription.create({ userId: ada.user._id, endpoint: subscription().endpoint, keys: subscription().keys }) // from before sessions were stored
      await createSessions(sessionConfig(true)).endAllForUser(ada.user._id)
      expect(await PushSubscription.countDocuments({ userId: ada.user._id })).toBe(0)
   })

   it('limits device and test calls per account', async () => {
      const limited = createApp(env, { ...deps, sendPush, pushRateLimits: { devices: 2, sniff: 2 } })
      const ada = await signedInUser(limited, 'Ada')
      const ben = await signedInUser(limited, 'Ben')
      expect((await as(ada.cookie, limited).post('/api/account/push/subscriptions', subscription())).status).toBe(201)
      expect((await as(ada.cookie, limited).post('/api/account/push/test')).status).toBe(200)
      expect((await as(ada.cookie, limited).post('/api/account/push/test')).status).toBe(429)
      // Another account (same IP) has its own budget.
      expect((await as(ben.cookie, limited).post('/api/account/push/subscriptions', subscription())).status).toBe(201)
   })

   it('the Anschnuffeln switch is on by default and can be turned off', async () => {
      const ada = await signedInUser(app, 'Ada')
      expect((await as(ada.cookie).get('/api/auth/me')).body.notifications).toMatchObject({ sniff: true })
      const res = await as(ada.cookie).patch('/api/account/notifications', { sniff: false })
      expect(res.body.notifications).toMatchObject({ sniff: false, shopping: true })
      expect((await as(ada.cookie).patch('/api/account/notifications', { sniff: 'no' })).status).toBe(400)
      expect((await as(ada.cookie).patch('/api/account/notifications', { other: true })).status).toBe(400)
   })
})

describe('Anschnuffeln', () => {
   type Person = { mid: string; cookie: string }
   let base: string
   let ada: Person
   let ben: Person
   let cleo: Person
   let dora: Person
   let kid: string

   beforeAll(async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-08T10:00:00Z') })
      const owner = await signedInUser(app, 'Ada')
      const hid: string = (await as(owner.cookie).post('/api/households', { name: 'Home' })).body.id
      base = `/api/households/${hid}`
      const join = async (fname: string): Promise<Person> => {
         const u = await signedInUser(app, fname)
         const m = await Membership.create({ householdId: hid, userId: u.user._id, role: 'member' })
         return { mid: m.id as string, cookie: u.cookie }
      }
      ada = { mid: (await Membership.findOne({ householdId: hid, userId: owner.user._id }))?.id as string, cookie: owner.cookie }
      ben = await join('Ben') // a device
      cleo = await join('Cleo') // no device
      dora = await join('Dora') // a device, but muted
      kid = (await Membership.create({ householdId: hid, role: 'member', profile: { fname: 'Kim', lname: 'Kid' } })).id as string
      for (const p of [ada, ben, dora]) await as(p.cookie).post('/api/account/push/subscriptions', subscription())
      await as(dora.cookie).patch('/api/account/notifications', { sniff: false })
   })
   afterAll(() => vi.useRealTimers())

   it('lists everyone with whether they can be sniffed', async () => {
      const res = await as(ben.cookie).get(`${base}/sniff`)
      expect(res.status).toBe(200)
      expect(res.body.configured).toBe(true)
      const status = Object.fromEntries(res.body.members.map((m: { memberId: string; status: string }) => [m.memberId, m.status]))
      expect(status).toEqual({ [ada.mid]: 'ready', [ben.mid]: 'ready', [cleo.mid]: 'no-devices', [dora.mid]: 'muted', [kid]: 'no-account' })
   })

   it('sends one notification to every device of that person, with a way back to the sender', async () => {
      sent.length = 0
      const res = await as(ben.cookie).post(`${base}/sniff`, { memberId: ada.mid })
      expect([res.status, res.body]).toEqual([200, { sent: 1, expired: 0, failed: 0 }])
      expect(sent).toHaveLength(1)
      expect(sent[0]?.message).toEqual({
         title: 'Ben hat dich angeschnuffelt 🐼',
         body: 'Tippe, um zurückzuschnuffeln.',
         url: `/board?tab=sniff&household=${base.split('/').pop()}&from=${ben.mid}`,
         tag: `sniff-${ben.mid}`,
      })
      expect(sent[0]?.options).toEqual({ ttlSeconds: 3600, topic: `sniff-${ben.mid}` })
   })

   it('once per 30 seconds per sender and recipient', async () => {
      vi.setSystemTime(new Date('2026-12-08T11:00:00Z'))
      expect((await as(ada.cookie).post(`${base}/sniff`, { memberId: ben.mid })).status).toBe(200)
      vi.setSystemTime(new Date('2026-12-08T11:00:20Z'))
      const again = await as(ada.cookie).post(`${base}/sniff`, { memberId: ben.mid })
      expect([again.status, again.headers['retry-after'], again.body.message]).toEqual([429, '10', 'You can sniff Ben again in 10 s.'])
      const listed = (await as(ada.cookie).get(`${base}/sniff`)).body.members.find((m: { memberId: string }) => m.memberId === ben.mid)
      expect(listed.cooldownSeconds).toBe(10)
      // Others aren't held up, and Ben can sniff back.
      expect((await as(ben.cookie).post(`${base}/sniff`, { memberId: ada.mid })).status).toBe(200)
      vi.setSystemTime(new Date('2026-12-08T11:00:30Z'))
      expect((await as(ada.cookie).post(`${base}/sniff`, { memberId: ben.mid })).status).toBe(200)
   })

   it('requests sent at the same moment deliver only once', async () => {
      vi.setSystemTime(new Date('2026-12-08T11:30:00Z'))
      sent.length = 0
      const results = await Promise.all(Array.from({ length: 5 }, () => as(cleo.cookie).post(`${base}/sniff`, { memberId: ben.mid })))
      expect(results.map((r) => r.status).sort()).toEqual([200, 429, 429, 429, 429])
      expect(sent).toHaveLength(1)
   })

   it('nothing delivered gives the turn back', async () => {
      vi.setSystemTime(new Date('2026-12-08T11:40:00Z'))
      const benUserId = (await Membership.findById(ben.mid).lean())?.userId
      if (!benUserId) throw new Error('Ben has an account')
      const bensDevice = (await PushSubscription.findOne({ userId: benUserId }).lean())?.endpoint ?? ''
      answers.set(bensDevice, 'failed')
      expect((await as(cleo.cookie).post(`${base}/sniff`, { memberId: ben.mid })).body).toEqual({ sent: 0, expired: 0, failed: 1 })
      answers.delete(bensDevice)
      expect((await as(cleo.cookie).post(`${base}/sniff`, { memberId: ben.mid })).status).toBe(200)
   })

   it('you can sniff yourself', async () => {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'))
      expect((await as(ada.cookie).post(`${base}/sniff`, { memberId: ada.mid })).body).toEqual({ sent: 1, expired: 0, failed: 0 })
   })

   it('refuses people who can’t be sniffed, with the reason', async () => {
      vi.setSystemTime(new Date('2026-12-08T13:00:00Z'))
      const refusal = async (memberId: string) => {
         const res = await as(ada.cookie).post(`${base}/sniff`, { memberId })
         return [res.status, res.body.message]
      }
      expect(await refusal(cleo.mid)).toEqual([409, "Cleo hasn't turned on notifications on any device."])
      expect(await refusal(dora.mid)).toEqual([409, "Dora's notifications are off."])
      expect(await refusal(kid)).toEqual([409, "Kim is a profile without an account, so there's no device to sniff."])
      expect((await refusal('000000000000000000000000'))[0]).toBe(404)
      expect((await refusal('nope'))[0]).toBe(404)
   })

   it('names the household when the recipient has several', async () => {
      vi.setSystemTime(new Date('2026-12-08T14:00:00Z'))
      const other = await signedInUser(app, 'Olga')
      const second: string = (await as(other.cookie).post('/api/households', { name: 'WG Sonnenallee' })).body.id
      const benUserId = (await Membership.findById(ben.mid).lean())?.userId ?? null
      await Membership.create({ householdId: second, userId: benUserId, role: 'member' })
      sent.length = 0
      await as(ada.cookie).post(`${base}/sniff`, { memberId: ben.mid })
      expect(sent[0]?.message.body).toBe('Home')

      // One cooldown per pair of people, whichever shared household it's sent from.
      const adaUserId = (await Membership.findById(ada.mid).lean())?.userId ?? null
      await Membership.create({ householdId: second, userId: adaUserId, role: 'member' })
      const viaSecond = await as(ada.cookie).post(`/api/households/${second}/sniff`, { memberId: (await Membership.findOne({ householdId: second, userId: benUserId }).lean())?._id.toString() })
      expect(viaSecond.status).toBe(429)
   })

   it('is only for members', async () => {
      const stranger = await signedInUser(app, 'Stranger')
      expect((await as(stranger.cookie).get(`${base}/sniff`)).status).toBe(404)
      expect((await as(stranger.cookie).post(`${base}/sniff`, { memberId: ada.mid })).status).toBe(404)
   })

   it('owners and admins switch it off for the household', async () => {
      expect((await as(ben.cookie).patch(`${base}/motivation`, { sniff: false })).status).toBe(403)
      const res = await as(ada.cookie).patch(`${base}/motivation`, { sniff: false })
      expect(res.body.motivation.sniff).toBe(false)
      vi.setSystemTime(new Date('2026-12-08T15:00:00Z'))
      const off = await as(ben.cookie).post(`${base}/sniff`, { memberId: ada.mid })
      expect([off.status, off.body.code]).toEqual([403, 'SNIFF_OFF'])
      expect((await as(ben.cookie).get(`${base}/sniff`)).status).toBe(403)
      await as(ada.cookie).patch(`${base}/motivation`, { sniff: true })
      expect((await as(ben.cookie).post(`${base}/sniff`, { memberId: ada.mid })).status).toBe(200)
   })
})
