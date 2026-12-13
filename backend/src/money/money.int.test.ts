import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app'
import { loadEnv } from '../config/env'
import { Membership, type Role } from '../models/membershipModel'
import { Expense, MoneyPayment } from '../models/moneyModels'
import type { PushMessage, PushTarget } from '../push/pushSender'
import { realtime } from '../socket/realtime'
import { useTestDatabase } from '../test/db'
import { signedInUser } from '../test/users'

useTestDatabase()

const NOW = new Date('2026-12-13T10:00:00Z')
const env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'set-by-useTestDatabase', MAILER_KEY: 'k'.repeat(32), AVATAR_UPLOAD_DIR: 'unused' })
const H = { 'X-Requested-With': 'fetch' }

/** A fake push service: who got what. */
const sent: { endpoint: string; message: PushMessage }[] = []
const sendPush = async (target: PushTarget, message: PushMessage) => {
   sent.push({ endpoint: target.endpoint, message })
   return 'sent' as const
}
const app = createApp(env, {
   sendMail: async () => undefined,
   isBreached: async () => false,
   rateLimits: { login: 1000, email: 1000, token: 1000, search: 1000 },
   sendPush,
})

let notices: ReturnType<typeof vi.spyOn>
beforeAll(() => {
   vi.useFakeTimers({ toFake: ['Date'], now: NOW })
   notices = vi.spyOn(realtime, 'householdChanged')
})
afterAll(() => vi.useRealTimers())
afterEach(() => {
   sent.length = 0
   notices.mockClear()
})
const notified = (hid: string) => notices.mock.calls.some((call: unknown[]) => String(call[0]) === hid && call[1] === 'money')

const as = (cookie: string) => ({
   get: (url: string) => request(app).get(url).set('Cookie', cookie),
   post: (url: string, body: object = {}) => request(app).post(url).set(H).set('Cookie', cookie).send(body),
   put: (url: string, body: object) => request(app).put(url).set(H).set('Cookie', cookie).send(body),
   patch: (url: string, body: object) => request(app).patch(url).set(H).set('Cookie', cookie).send(body),
   del: (url: string) => request(app).delete(url).set(H).set('Cookie', cookie),
})

let device = 0
type Person = ReturnType<typeof as> & { mid: string; endpoint: string }

/** A household with Ada (owner); everyone added has one push device. */
async function home() {
   const make = async (fname: string, hid: string | null, role: Role = 'member') => {
      const user = await signedInUser(app, fname)
      const api = as(user.cookie)
      const householdId = hid ?? ((await api.post('/api/households', { name: 'Home' })).body.id as string)
      const membership = hid ? await Membership.create({ householdId, userId: user.user._id, role }) : await Membership.findOne({ householdId, userId: user.user._id })
      const endpoint = `https://fcm.googleapis.com/fcm/send/m-${++device}`
      await api.post('/api/account/push/subscriptions', { endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } })
      return { ...api, mid: membership?.id as string, endpoint, hid: householdId }
   }
   const ada = await make('Ada', null, 'owner')
   const hid = ada.hid
   const money = `/api/households/${hid}/money`
   const overview = async (who: Person = ada, months = 'from=2026-12&to=2026-12') => (await who.get(`${money}?${months}`)).body
   const expense = (who: Person, body: Partial<Record<string, unknown>> = {}) =>
      who.post(`${money}/expenses`, { title: 'Weekly shop', amountCents: 3000, category: 'groceries', date: '2026-12-12', payerId: who.mid, split: { mode: 'equal', people: [] }, ...body })
   const profile = async () => (await Membership.create({ householdId: hid, role: 'member', profile: { fname: 'Kid', lname: 'Kid' } })).id as string
   notices.mockClear()
   return { hid, money, ada, join: (fname: string, role?: Role) => make(fname, hid, role), overview, expense, profile }
}
const equal = (...people: Person[]) => ({ mode: 'equal', people: people.map((p) => ({ memberId: p.mid })) })
const to = (p: Person) => sent.filter((s) => s.endpoint === p.endpoint)
/** Until no push has gone out for a while (the notifier isn't awaited). */
const settled = async () => {
   let seen = -1
   for (let i = 0; i < 25 && seen !== sent.length; i++) {
      seen = sent.length
      await new Promise((resolve) => setTimeout(resolve, 200))
   }
}

describe('expenses and balances', () => {
   it('records an expense with its worked-out shares; balances and settle-up follow; live update', async () => {
      const { hid, money, ada, join, expense, overview } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')

      // 10,00 € among three: 3,34 + 3,33 + 3,33.
      const res = await expense(ada, { amountCents: 1000, split: equal(ada, ben, cleo) })
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ createdBy: ada.mid, payerId: ada.mid, title: 'Weekly shop', amountCents: 1000, category: 'groceries', date: '2026-12-12', editedAt: null })
      expect(res.body.shares).toEqual([
         { memberId: ada.mid, cents: 334 },
         { memberId: ben.mid, cents: 333 },
         { memberId: cleo.mid, cents: 333 },
      ])
      expect(notified(hid)).toBe(true)

      // Ben pays 6,00 € for Ben and Cleo at 2:1 → 4,00 + 2,00.
      await expense(ben, { amountCents: 600, split: { mode: 'shares', people: [{ memberId: ben.mid, weight: 2 }, { memberId: cleo.mid, weight: 1 }] } })
      // Ada +10,00 −3,34 = +6,66; Ben −3,33 +6,00 −4,00 = −1,33; Cleo −3,33 −2,00 = −5,33.
      const view = await overview(cleo)
      expect(view.balances).toEqual([
         { memberId: ada.mid, cents: 666 },
         { memberId: ben.mid, cents: -133 },
         { memberId: cleo.mid, cents: -533 },
      ])
      expect(view.settleUp).toEqual([
         { fromId: cleo.mid, toId: ada.mid, cents: 533 },
         { fromId: ben.mid, toId: ada.mid, cents: 133 },
      ])
      expect(view.expenses).toHaveLength(2)
      expect([...view.people].sort()).toEqual([ada.mid, ben.mid, cleo.mid].sort())
      expect(view.canChangeAll).toBe(false)

      // Paying the suggestions settles everyone.
      for (const t of view.settleUp) expect((await cleo.post(`${money}/payments`, { fromId: t.fromId, toId: t.toId, amountCents: t.cents, date: '2026-12-13' })).status).toBe(201)
      const after = await overview(ada)
      expect(after.balances).toEqual([])
      expect(after.settleUp).toEqual([])
      expect(after.payments).toHaveLength(2)
      expect(after.canChangeAll).toBe(true)
   })

   it('lists only the months asked for, newest first; balances count everything', async () => {
      const { ada, join, expense, overview } = await home()
      const ben = await join('Ben')
      await expense(ada, { date: '2026-10-31', title: 'October', split: equal(ben) })
      await expense(ada, { date: '2026-11-01', title: 'November', split: equal(ben) })
      await expense(ada, { date: '2026-12-31', title: 'December', split: equal(ben) })
      const view = await overview(ada, 'from=2026-11&to=2026-12')
      expect(view.expenses.map((e: { title: string }) => e.title)).toEqual(['December', 'November'])
      expect(view.balances).toEqual([
         { memberId: ada.mid, cents: 9000 },
         { memberId: ben.mid, cents: -9000 },
      ])
   })

   it('validates the input', async () => {
      const { money, ada, join, expense, profile } = await home()
      const ben = await join('Ben')
      const kid = await profile()
      const problem = async (body: object) => {
         const res = await expense(ada, body)
         expect(res.status).toBe(400)
         return res.body.message as string
      }
      await problem({ amountCents: 0, split: equal(ada) })
      await problem({ amountCents: 12.5, split: equal(ada) })
      await problem({ category: 'casino', split: equal(ada) })
      await problem({ date: '2026-13-01', split: equal(ada) })
      await problem({ title: '  ', split: equal(ada) })
      expect(await problem({ split: equal() })).toBe('Pick at least one person to split with.')
      expect(await problem({ split: { mode: 'exact', people: [{ memberId: ada.mid, cents: 1000 }, { memberId: ben.mid, cents: 1000 }] } })).toBe('The parts add up to 20,00 €, not 30,00 €.')
      // Profiles (no login) don't take part (user decision).
      expect(await problem({ split: { mode: 'equal', people: [{ memberId: kid }] } })).toBe('Split only with people of the household.')
      expect(await problem({ payerId: kid, split: equal(ada) })).toBe('Pick who paid from the household.')

      // Someone from another household.
      const other = await home()
      expect(await problem({ split: equal(other.ada) })).toBe('Split only with people of the household.')

      const payment = async (body: object) => (await ada.post(`${money}/payments`, { fromId: ben.mid, toId: ada.mid, amountCents: 500, date: '2026-12-13', ...body })).status
      expect(await payment({ toId: ben.mid })).toBe(400)
      expect(await payment({ fromId: kid })).toBe(400)
      expect(await payment({ amountCents: -5 })).toBe(400)
      expect((await ada.get(`${money}?from=2026-12&to=2026-11`)).status).toBe(400)
      expect((await ada.get(`${money}`)).status).toBe(400)
   })

   it('strangers get 404; nothing of another household is visible or changeable', async () => {
      const { money, ada, expense } = await home()
      const created = (await expense(ada, { split: equal(ada) })).body
      const stranger = await home()
      expect((await stranger.ada.get(`${money}?from=2026-12&to=2026-12`)).status).toBe(404)
      // Their own household, our expense id: not found.
      expect((await stranger.ada.put(`${stranger.money}/expenses/${created.id}`, { title: 'Mine', amountCents: 100, category: 'other', date: '2026-12-12', payerId: stranger.ada.mid, split: equal(stranger.ada) })).status).toBe(404)
      expect((await stranger.ada.del(`${stranger.money}/expenses/${created.id}`)).status).toBe(404)
      expect((await stranger.ada.del(`${stranger.money}/expenses/not-an-id`)).status).toBe(404)
      expect(await Expense.countDocuments({ _id: created.id })).toBe(1)
   })
})

describe('who may change entries', () => {
   it('who entered it and admins/owners edit and delete; other members get 403', async () => {
      const { money, ada, join, expense } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      const dora = await join('Dora', 'admin')
      const bens = (await expense(ben, { split: equal(ben, cleo) })).body
      const body = { title: 'Big shop', amountCents: 4000, category: 'household', date: '2026-12-11', payerId: ben.mid, split: equal(ben, cleo) }

      expect((await cleo.put(`${money}/expenses/${bens.id}`, body)).status).toBe(403)
      expect((await cleo.del(`${money}/expenses/${bens.id}`)).status).toBe(403)

      const edited = await ben.put(`${money}/expenses/${bens.id}`, body)
      expect(edited.status).toBe(200)
      expect(edited.body).toMatchObject({ title: 'Big shop', amountCents: 4000, category: 'household', date: '2026-12-11', createdBy: ben.mid, editedAt: NOW.toISOString() })
      expect(edited.body.shares.map((s: { cents: number }) => s.cents)).toEqual([2000, 2000])
      expect((await dora.put(`${money}/expenses/${bens.id}`, { ...body, title: 'Fixed by admin' })).status).toBe(200)

      const payment = (await ben.post(`${money}/payments`, { fromId: cleo.mid, toId: ben.mid, amountCents: 2000, date: '2026-12-13', note: 'cash' })).body
      expect(payment).toMatchObject({ createdBy: ben.mid, fromId: cleo.mid, toId: ben.mid, amountCents: 2000, note: 'cash' })
      expect((await cleo.del(`${money}/payments/${payment.id}`)).status).toBe(403)
      expect((await ben.put(`${money}/payments/${payment.id}`, { fromId: cleo.mid, toId: ben.mid, amountCents: 1500, date: '2026-12-13' })).body.amountCents).toBe(1500)
      expect((await ada.del(`${money}/payments/${payment.id}`)).status).toBe(204)
      expect((await ada.del(`${money}/expenses/${bens.id}`)).status).toBe(204)
      expect(await Expense.countDocuments({ householdId: ben.hid })).toBe(0)
      expect(await MoneyPayment.countDocuments({ householdId: ben.hid })).toBe(0)
   })

   it('someone who left keeps their balance; they can still be paid and old entries stay editable', async () => {
      const { money, ada, join, expense, overview } = await home()
      const ben = await join('Ben')
      const lunch = (await expense(ada, { amountCents: 2000, split: equal(ada, ben) })).body
      await Membership.deleteOne({ _id: ben.mid })

      const view = await overview(ada)
      expect(view.people).toEqual([ada.mid])
      expect(view.balances).toEqual([
         { memberId: ada.mid, cents: 1000 },
         { memberId: ben.mid, cents: -1000 },
      ])
      // New expenses can't include them…
      expect((await expense(ada, { split: equal(ada, ben) })).status).toBe(400)
      // …but the old one can still be edited with them in it, and their debt can be recorded as paid.
      expect((await ada.put(`${money}/expenses/${lunch.id}`, { title: 'Lunch', amountCents: 2400, category: 'leisure', date: '2026-12-12', payerId: ada.mid, split: equal(ada, ben) })).status).toBe(200)
      expect((await ada.post(`${money}/payments`, { fromId: ben.mid, toId: ada.mid, amountCents: 1200, date: '2026-12-13' })).status).toBe(201)
      expect((await overview(ada)).balances).toEqual([])
      // Settled and gone: no longer a valid party.
      expect((await ada.post(`${money}/payments`, { fromId: ben.mid, toId: ada.mid, amountCents: 100, date: '2026-12-13' })).status).toBe(400)
   })

   it('deleting the household deletes its money', async () => {
      const { hid, ada, join, expense, money } = await home()
      const ben = await join('Ben')
      await expense(ada, { split: equal(ada, ben) })
      expect((await ada.post(`${money}/payments`, { fromId: ben.mid, toId: ada.mid, amountCents: 100, date: '2026-12-13' })).status).toBe(201)
      expect((await ada.del(`/api/households/${hid}`)).status).toBe(204)
      expect(await Expense.countDocuments({ householdId: hid })).toBe(0)
      expect(await MoneyPayment.countDocuments({ householdId: hid })).toBe(0)
   })
})

describe('push on a new expense', () => {
   it('goes to everyone with a part and the payer, not to who entered it, each with their share', async () => {
      const { ada, join, expense } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      const dora = await join('Dora')
      // Ada enters that Ben paid 42,10 € for Ben and Cleo; Ada and Dora have no part.
      await expense(ada, { amountCents: 4210, payerId: ben.mid, split: { mode: 'exact', people: [{ memberId: ben.mid, cents: 2110 }, { memberId: cleo.mid, cents: 2100 }] } })
      await settled()
      expect(to(ada)).toEqual([])
      expect(to(dora)).toEqual([])
      expect(to(cleo).map((s) => s.message)).toEqual([
         { title: 'Ada added Groceries: 42,10 €', body: 'Your share 21,00 € · Weekly shop', url: `/money?household=${ada.hid}`, tag: expect.stringMatching(/^expense-/) },
      ])
      expect(to(ben).map((s) => s.message.body)).toEqual(['Your share 21,10 € · Weekly shop'])
   })

   it('a payer without a share hears it without a share line; the Money switch turns it off; edits and payments are quiet', async () => {
      const { money, ada, join, expense } = await home()
      const ben = await join('Ben')
      const cleo = await join('Cleo')
      await cleo.patch('/api/account/notifications', { money: false })
      const created = (await expense(ada, { amountCents: 1000, payerId: ben.mid, split: equal(ada, cleo) })).body
      await settled()
      expect(to(ben).map((s) => s.message.body)).toEqual(['Weekly shop'])
      expect(to(cleo)).toEqual([])

      sent.length = 0
      await ada.put(`${money}/expenses/${created.id}`, { title: 'Changed', amountCents: 1200, category: 'other', date: '2026-12-12', payerId: ben.mid, split: equal(ada, cleo) })
      await ada.post(`${money}/payments`, { fromId: ada.mid, toId: ben.mid, amountCents: 600, date: '2026-12-13' })
      await settled()
      expect(sent).toEqual([])
   })
})
