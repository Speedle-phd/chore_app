import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app'
import { loadEnv } from '../config/env'
import { Membership, type Role } from '../models/membershipModel'
import { DailyPush } from '../models/reminderDigestModel'
import { useTestDatabase } from '../test/db'
import { signedInUser } from '../test/users'
import { runDailyPushes } from './dailyPushJob'
import type { PushMessage, PushTarget } from './pushSender'
import { createPushService } from './pushService'

useTestDatabase()

// Wednesday 25 March 2026, 12:00 in Berlin. Only Date is faked; timers (the shopping bundle) run normally.
const NOW = new Date('2026-03-25T11:00:00Z')
const TZ = 'Europe/Berlin'
// Wide enough that a slow full-suite run still gets every request of a test into one bundle.
const BUNDLE_MS = 1000

const env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'set-by-useTestDatabase', MAILER_KEY: 'k'.repeat(32), AVATAR_UPLOAD_DIR: 'unused' })
const H = { 'X-Requested-With': 'fetch' }

/** A fake push service: who got what. */
const sent: { endpoint: string; message: PushMessage; options: { ttlSeconds: number; topic?: string } }[] = []
const sendPush = async (target: PushTarget, message: PushMessage, options: { ttlSeconds: number; topic?: string }) => {
   sent.push({ endpoint: target.endpoint, message, options })
   return 'sent' as const
}
const app = createApp(env, {
   sendMail: async () => undefined,
   isBreached: async () => false,
   rateLimits: { login: 1000, email: 1000, token: 1000, search: 1000 },
   sendPush,
   shoppingBundleMs: BUNDLE_MS,
   chatBundleMs: BUNDLE_MS,
})

beforeAll(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }))
afterAll(() => vi.useRealTimers())
afterEach(() => {
   sent.length = 0
   vi.setSystemTime(NOW)
})

const as = (cookie: string) => ({
   get: (url: string) => request(app).get(url).set('Cookie', cookie),
   post: (url: string, body: object = {}) => request(app).post(url).set(H).set('Cookie', cookie).send(body),
   patch: (url: string, body: object) => request(app).patch(url).set(H).set('Cookie', cookie).send(body),
   put: (url: string, body: object) => request(app).put(url).set(H).set('Cookie', cookie).send(body),
   form: (url: string, fields: Record<string, string>) => Object.entries(fields).reduce((r, [k, v]) => r.field(k, v), request(app).post(url).set(H).set('Cookie', cookie)),
   del: (url: string) => request(app).delete(url).set(H).set('Cookie', cookie),
})

let device = 0
type Person = { mid: string; endpoint: string; api: ReturnType<typeof as> }

/** A household; everyone added gets one push device (its endpoint tells who received what). */
async function home() {
   const make = async (fname: string, hid: string | null, role: Role = 'member'): Promise<Person & { hid: string }> => {
      const user = await signedInUser(app, fname)
      const api = as(user.cookie)
      const householdId = hid ?? ((await api.post('/api/households', { name: 'Home' })).body.id as string)
      const membership = hid ? await Membership.create({ householdId, userId: user.user._id, role }) : await Membership.findOne({ householdId, userId: user.user._id })
      const endpoint = `https://fcm.googleapis.com/fcm/send/n-${++device}`
      await api.post('/api/account/push/subscriptions', { endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } })
      return { mid: membership?.id as string, endpoint, api, hid: householdId }
   }
   const ada = await make('Ada', null, 'owner')
   const hid = ada.hid
   return { hid, base: `/api/households/${hid}`, ada, join: (fname: string) => make(fname, hid) }
}
const to = (p: Person) => sent.filter((s) => s.endpoint === p.endpoint)
/** Until no push has gone out for a while: the turn notices of earlier writes are sent in the background. */
const settled = async () => {
   let seen = -1
   for (let i = 0; i < 25 && seen !== sent.length; i++) {
      seen = sent.length
      await new Promise((resolve) => setTimeout(resolve, 300))
   }
}
const nothingFor = async (ms: number) => {
   await new Promise((resolve) => setTimeout(resolve, ms))
   return sent.length
}

describe('notification settings', () => {
   it('every kind is on by default; any of them can be switched', async () => {
      const ada = await signedInUser(app, 'Ada')
      const api = as(ada.cookie)
      expect((await api.get('/api/auth/me')).body.notifications).toEqual({ sniff: true, shopping: true, turns: true, daily: true, chat: true, board: true, money: true, emailDigest: true })
      const res = await api.patch('/api/account/notifications', { shopping: false, emailDigest: false })
      expect(res.body.notifications).toEqual({ sniff: true, shopping: false, turns: true, daily: true, chat: true, board: true, money: true, emailDigest: false })
      expect((await api.patch('/api/account/notifications', {})).status).toBe(400)
      expect((await api.patch('/api/account/notifications', { weekly: true })).status).toBe(400)
   })
})

describe('shopping additions', () => {
   it('bundles one person’s additions per list and tells everyone else once', async () => {
      const { base, ada, join, hid } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      await cleo.api.patch('/api/account/notifications', { shopping: false })
      const list = (await ada.api.get(`${base}/shopping/lists`)).body[0] as { id: string }
      await ada.api.post(`${base}/shopping/lists/${list.id}/items`, { name: 'Milk' })
      await ada.api.post(`${base}/shopping/lists/${list.id}/items/batch`, { items: [{ name: 'Eggs' }, { name: 'Bread' }, { name: 'Butter' }, { name: 'Salt' }] })
      expect(sent).toHaveLength(0) // not before the bundle ends

      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message).toMatchObject({
         title: 'Ada added 5 items to Groceries',
         body: 'Milk, Eggs, Bread +2',
         url: `/shopping-list?list=${list.id}&household=${hid}`,
      })
      expect(to(ada)).toHaveLength(0) // never the person who added
      expect(to(cleo)).toHaveLength(0) // switched off
      expect(await nothingFor(BUNDLE_MS)).toBe(1)
   })

   it('leaves out what was removed or went straight into the basket', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const list = (await ada.api.get(`${base}/shopping/lists`)).body[0] as { id: string }
      const oops = (await ada.api.post(`${base}/shopping/lists/${list.id}/items`, { name: 'Salz' })).body as { id: string }
      await ada.api.del(`${base}/shopping/lists/${list.id}/items/${oops.id}`)
      await ada.api.post(`${base}/shopping/lists/${list.id}/items/batch`, { items: [{ name: 'Tea', checked: true }] })
      expect(await nothingFor(BUNDLE_MS * 1.5)).toBe(0)

      await ada.api.post(`${base}/shopping/lists/${list.id}/items`, { name: 'Coffee' })
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message.title).toBe('Ada added Coffee to Groceries')
   })
})

/** The clock is faked and stands still: messages written "later" need a later time than joining. */
const at = (minutes: number) => vi.setSystemTime(new Date(NOW.getTime() + minutes * 60_000))

describe('chat messages', () => {
   it('bundles new messages per household and leaves out who read them meanwhile', async () => {
      const { base, ada, join, hid } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      const dan = await join('Dan')
      await dan.api.patch('/api/account/notifications', { chat: false })
      at(1)
      await ada.api.post(`${base}/chat/messages`, { text: 'See you at 7' })
      at(2)
      const last = (await ada.api.post(`${base}/chat/messages`, { text: 'Bring bread' })).body as { id: string }
      expect(sent).toHaveLength(0) // not before the bundle ends
      // Cleo has the chat open and reads both.
      expect((await cleo.api.post(`${base}/chat/read`, { upTo: last.id })).status).toBe(200)

      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message).toMatchObject({ title: 'Ada', body: 'Bring bread (+1 more)', url: `/board?tab=chat&household=${hid}`, tag: `chat-${hid}` })
      expect(to(ben)[0]?.options).toMatchObject({ topic: `chat-${hid}`, ttlSeconds: 12 * 60 * 60 })
      expect(to(ada)).toHaveLength(0) // never about your own messages
      expect(to(cleo)).toHaveLength(0) // read in the app meanwhile
      expect(to(dan)).toHaveLength(0) // switched off
      expect(await nothingFor(BUNDLE_MS)).toBe(1)
   })

   it('several writers; the next bundle counts everything still unread', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      at(1)
      await ada.api.post(`${base}/chat/messages`, { text: 'Dinner?' })
      at(2)
      await ben.api.post(`${base}/chat/messages`, { text: 'Yes please' })
      await vi.waitFor(() => expect(to(cleo)).toHaveLength(1), { timeout: 5000 })
      expect(to(cleo)[0]?.message).toMatchObject({ title: 'Ben, Ada', body: 'Ben: Yes please (+1 more)' })
      // Ada wrote before Ben: she hears about his answer only.
      await vi.waitFor(() => expect(to(ada)).toHaveLength(1), { timeout: 5000 })
      expect(to(ada)[0]?.message).toMatchObject({ title: 'Ben', body: 'Yes please' })
      await settled()
      sent.length = 0

      at(3)
      await ada.api.post(`${base}/chat/messages`, { text: 'At 7 then' })
      await vi.waitFor(() => expect(to(cleo)).toHaveLength(1), { timeout: 5000 })
      // Cleo still hasn't read anything: this one plus the two before.
      expect(to(cleo)[0]?.message).toMatchObject({ title: 'Ada', body: 'At 7 then (+2 more)' })
   })

   it('a message removed before the bundle ends isn’t announced', async () => {
      const { base, ada, join } = await home()
      await join('Ben')
      at(1)
      const oops = (await ada.api.post(`${base}/chat/messages`, { text: 'wrong chat' })).body as { id: string }
      expect((await ada.api.del(`${base}/chat/messages/${oops.id}`)).status).toBe(200)
      expect(await nothingFor(BUNDLE_MS * 1.5)).toBe(0)
   })
})

describe('chat and board: who hears nothing', () => {
   it('another household hears nothing; a profile in the household doesn’t get in the way', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      expect((await ada.api.form(`${base}/profiles`, { fname: 'Mia', lname: 'Kid' })).status).toBe(201)
      const zoe = (await home()).ada // her own household, with a device
      at(1)
      await ada.api.post(`${base}/chat/messages`, { text: 'Hello home' })
      await ada.api.post(`${base}/posts`, { kind: 'note', text: 'Bins on Monday' })
      await vi.waitFor(() => expect(to(ben)).toHaveLength(2), { timeout: 5000 })
      expect(to(ben).map((s) => s.message.title).sort()).toEqual(['Ada', 'Ada posted a note'])
      await settled()
      expect(to(zoe)).toHaveLength(0)
   })

   it('votes and closing a poll don’t notify', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const poll = (await ada.api.post(`${base}/posts`, { kind: 'poll', text: 'Pizza or pasta?', options: ['Pizza', 'Pasta'] })).body as { id: string; poll: { options: { id: string }[] } }
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      sent.length = 0
      expect((await ben.api.put(`${base}/posts/${poll.id}/vote`, { optionIds: [poll.poll.options[0]?.id] })).status).toBe(200)
      expect((await ada.api.post(`${base}/posts/${poll.id}/close`)).status).toBe(200)
      expect(await nothingFor(300)).toBe(0)
   })

   it('someone who leaves during a chat bundle hears nothing; a deleted household sends nothing', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      at(1)
      await ada.api.post(`${base}/chat/messages`, { text: 'Who took my charger?' })
      expect((await ben.api.post(`${base}/leave`)).status).toBe(204)
      await vi.waitFor(() => expect(to(cleo)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)).toHaveLength(0)

      sent.length = 0
      const other = await home()
      const dan = await other.join('Dan')
      at(2)
      await other.ada.api.post(`${other.base}/chat/messages`, { text: 'Moving out' })
      expect((await other.ada.api.del(other.base)).status).toBe(204)
      expect(await nothingFor(BUNDLE_MS * 1.5)).toBe(0)
      expect(to(dan)).toHaveLength(0)
   })
})

describe('board notes and polls', () => {
   it('a new note goes to everyone else at once', async () => {
      const { base, ada, join, hid } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      await cleo.api.patch('/api/account/notifications', { board: false })
      const post = (await ada.api.post(`${base}/posts`, { kind: 'note', text: 'Plumber comes Friday' })).body as { id: string }
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message).toEqual({ title: 'Ada posted a note', body: 'Plumber comes Friday', url: `/board?household=${hid}`, tag: `post-${post.id}` })
      expect(to(ben)[0]?.options.ttlSeconds).toBe(24 * 60 * 60)
      expect(await nothingFor(300)).toBe(1) // not Ada, not Cleo (switched off)
   })

   it('a new poll shows its question', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      expect((await ada.api.post(`${base}/posts`, { kind: 'poll', text: 'Pizza or pasta?', options: ['Pizza', 'Pasta'] })).status).toBe(201)
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message).toMatchObject({ title: 'Ada started a poll', body: 'Pizza or pasta?' })
   })
})

const chore = (over: object = {}) => ({
   kind: 'chore',
   title: 'Dishes',
   allDay: false,
   start: '2026-03-25T19:00',
   end: '2026-03-25T19:30',
   timezone: TZ,
   rrule: 'FREQ=DAILY',
   ...over,
})
const status = (base: string, id: string, key: string) => `${base}/calendar-items/${id}/occurrences/${encodeURIComponent(key)}/status`

describe('your turn', () => {
   it('a new chore for someone else tells them; the creator hears nothing', async () => {
      const { base, ada, join, hid } = await home()
      const ben = await join('Ben')
      await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ben.mid, ada.mid] }))
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message).toMatchObject({ title: 'It’s your turn: Dishes', body: 'Due today', url: `/chores?household=${hid}` })
      expect(to(ben)[0]?.options.topic).toMatch(/^turn-[0-9a-f]{24}$/)
      expect(to(ada)).toHaveLength(0)
   })

   it('taking turns: marking it done tells whoever is next', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const entry = (await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ada.mid, ben.mid], chore: { rotation: true } }))).body as { id: string }
      expect(await nothingFor(200)).toBe(0) // today is Ada's turn, and she made it

      expect((await ada.api.post(status(base, entry.id, '2026-03-25T19:00'), { status: 'done' })).status).toBe(204)
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)[0]?.message.body).toBe('Due tomorrow')

      // Ben marks his; the turn comes back to Ada, who didn't do anything: she's told.
      await ben.api.post(status(base, entry.id, '2026-03-26T19:00'), { status: 'done' })
      await vi.waitFor(() => expect(to(ada)).toHaveLength(1), { timeout: 5000 })
   })

   it('“each of them” finishing one date doesn’t re-announce the next', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const entry = (await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ada.mid, ben.mid], chore: { assignmentMode: 'everyone' } }))).body as { id: string }
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      sent.length = 0
      await ben.api.post(status(base, entry.id, '2026-03-25T19:00'), { status: 'done' })
      await ada.api.post(status(base, entry.id, '2026-03-25T19:00'), { status: 'done' })
      expect(await nothingFor(300)).toBe(0)
   })

   it('giving the next date to someone else tells them', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      const entry = (await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ben.mid] }))).body as { id: string }
      await vi.waitFor(() => expect(to(ben)).toHaveLength(1), { timeout: 5000 })
      sent.length = 0
      const res = await ada.api.patch(`${base}/calendar-items/${entry.id}/occurrences/${encodeURIComponent('2026-03-25T19:00')}?scope=this`, { memberIds: [cleo.mid] })
      expect(res.status).toBe(204)
      await vi.waitFor(() => expect(to(cleo)).toHaveLength(1), { timeout: 5000 })
      expect(to(ben)).toHaveLength(0)
   })

   it('another household’s chore: still a 404, and nothing is sent', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      const entry = (await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ada.mid, ben.mid], chore: { rotation: true } }))).body as { id: string }
      await settled()
      sent.length = 0
      const stranger = (await home()).ada
      const res = await stranger.api.post(status(`/api/households/${stranger.hid}`, entry.id, '2026-03-25T19:00'), { status: 'done' })
      expect(res.status).toBe(404)
      expect(await nothingFor(300)).toBe(0)
   })

   it('respects the switch', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      await ben.api.patch('/api/account/notifications', { turns: false })
      await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ben.mid] }))
      expect(await nothingFor(300)).toBe(0)
   })
})

describe('morning push', () => {
   const push = createPushService({ sendPush, publicKey: 'test-public-key' })

   it('lists my open chores once a day, from 08:00 local time', async () => {
      const { base, ada, join, hid } = await home()
      const ben = await join('Ben')
      await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ben.mid] }))
      await ada.api.post(`${base}/calendar-items`, chore({ title: 'Bathroom', start: '2026-03-23T10:00', end: '2026-03-23T11:00', rrule: null, memberIds: [ben.mid] }))
      await ada.api.post(`${base}/calendar-items`, chore({ title: 'Bins', memberIds: [ada.mid] }))
      await settled()
      sent.length = 0

      // 07:30 in Berlin: too early.
      expect((await runDailyPushes({ now: new Date('2026-03-25T06:30:00Z'), push })).sent).toBe(0)
      const run = await runDailyPushes({ now: NOW, push })
      expect(to(ben).map((s) => s.message)).toEqual([{ title: '1 chore today, 1 overdue', body: 'Bathroom, Dishes', url: `/chores?household=${hid}`, tag: 'daily' }])
      expect(to(ada).map((s) => s.message.title)).toEqual(['1 chore today'])
      expect(run.sent).toBeGreaterThanOrEqual(2)

      // Once a day: a later run sends nothing new.
      await runDailyPushes({ now: new Date('2026-03-25T15:00:00Z'), push })
      expect(to(ben)).toHaveLength(1)
   })

   it('a push service outage is a failed day, tried again on the next run', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ben.mid] }))
      await settled()
      sent.length = 0
      let down = true
      const flaky = createPushService({
         sendPush: async (target, message, options) => (down && target.endpoint === ben.endpoint ? 'failed' : sendPush(target, message, options)),
         publicKey: 'test-public-key',
      })
      const benUserId = (await Membership.findById(ben.mid).lean())?.userId
      if (!benUserId) throw new Error('Ben has no account')
      await runDailyPushes({ now: NOW, push: flaky })
      expect(to(ben)).toHaveLength(0)
      expect(await DailyPush.findOne({ userId: benUserId, date: '2026-03-25' }).lean()).toMatchObject({ status: 'failed', attempts: 1 })

      down = false
      await runDailyPushes({ now: new Date(NOW.getTime() + 15 * 60_000), push: flaky })
      expect(to(ben).map((s) => s.message.title)).toEqual(['1 chore today'])
      expect(await DailyPush.findOne({ userId: benUserId, date: '2026-03-25' }).lean()).toMatchObject({ status: 'sent', attempts: 2 })
   })

   it('says nothing when nothing is due, and respects the switch', async () => {
      const { base, ada, join } = await home()
      const ben = await join('Ben')
      await ben.api.patch('/api/account/notifications', { daily: false })
      await ada.api.post(`${base}/calendar-items`, chore({ memberIds: [ben.mid] }))
      await settled()
      sent.length = 0
      await runDailyPushes({ now: NOW, push })
      expect(to(ben)).toHaveLength(0)
      expect(to(ada)).toHaveLength(0) // nothing of hers is due
      expect(await DailyPush.exists({ status: 'sent', count: 0 })).not.toBeNull()
   })
})
