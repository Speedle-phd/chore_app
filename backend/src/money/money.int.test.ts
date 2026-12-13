import { mkdtempSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Types } from 'mongoose'
import sharp from 'sharp'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app'
import { loadEnv } from '../config/env'
import { Membership, type Role } from '../models/membershipModel'
import { Expense, MoneyPayment, RecurringExpense } from '../models/moneyModels'
import { User } from '../models/userModel'
import type { PushMessage, PushTarget } from '../push/pushSender'
import { realtime } from '../socket/realtime'
import { addDueExpenses, runRecurringExpenses } from './recurringJob'
import { useTestDatabase } from '../test/db'
import { signedInUser } from '../test/users'

useTestDatabase()

const NOW = new Date('2026-12-13T10:00:00Z')
const receiptDir = mkdtempSync(path.join(os.tmpdir(), 'receipts-'))
const env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'set-by-useTestDatabase', MAILER_KEY: 'k'.repeat(32), AVATAR_UPLOAD_DIR: 'unused', RECEIPT_UPLOAD_DIR: receiptDir })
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
afterAll(async () => {
   vi.useRealTimers()
   await rm(receiptDir, { recursive: true, force: true })
})
afterEach(() => {
   sent.length = 0
   notices.mockClear()
})
const notified = (hid: string) => notices.mock.calls.some((call: unknown[]) => String(call[0]) === hid && call[1] === 'money')

const as = (cookie: string) => ({
   cookie,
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

/** "Netflix, monthly" paid by `who` for themselves; `schedule` overrides parts of the schedule. */
const recurringBody = (who: Person, schedule: Partial<Record<string, unknown>> = {}, body: Partial<Record<string, unknown>> = {}) => ({
   title: 'Netflix',
   amountCents: 1799,
   category: 'leisure',
   payerId: who.mid,
   split: { mode: 'equal', people: [{ memberId: who.mid }] },
   schedule: { unit: 'month', interval: 1, startDate: '2026-12-13', endDate: null, ...schedule },
   ...body,
})
/** Dates of the expenses a recurring entry has added so far. */
const addedDates = async (recurringId: string) => (await Expense.find({ recurringId }).sort({ date: 1 }).lean()).map((e) => e.date)
/** A worker run at `iso` (real time is faked to NOW for the API). */
const runAt = (iso: string) => runRecurringExpenses({ now: new Date(iso) })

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
      expect((await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).status).toBe(201)
      expect((await ada.del(`/api/households/${hid}`)).status).toBe(204)
      expect(await Expense.countDocuments({ householdId: hid })).toBe(0)
      expect(await MoneyPayment.countDocuments({ householdId: hid })).toBe(0)
      expect(await RecurringExpense.countDocuments({ householdId: hid })).toBe(0)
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

describe('statistics', () => {
   it('per month and category: the household total and my share; payments don’t count', async () => {
      const { money, ada, join, expense } = await home()
      const ben = await join('Ben')
      await expense(ada, { date: '2026-10-05', amountCents: 4000, split: equal(ada, ben) })
      await expense(ben, { date: '2026-10-28', amountCents: 90000, category: 'rent', payerId: ben.mid, split: equal(ada, ben) })
      await expense(ben, { date: '2026-12-01', amountCents: 1500, category: 'leisure', payerId: ben.mid, split: equal(ben) })
      await ada.post(`${money}/payments`, { fromId: ada.mid, toId: ben.mid, amountCents: 5000, date: '2026-11-15' })

      const res = await ada.get(`${money}/stats?from=2026-10&to=2026-12`)
      expect(res.status).toBe(200)
      expect(res.body.months).toEqual([
         {
            month: '2026-10',
            totalCents: 94000,
            mineCents: 47000,
            categories: [
               { category: 'rent', totalCents: 90000, mineCents: 45000 },
               { category: 'groceries', totalCents: 4000, mineCents: 2000 },
            ],
         },
         { month: '2026-11', totalCents: 0, mineCents: 0, categories: [] },
         { month: '2026-12', totalCents: 1500, mineCents: 0, categories: [{ category: 'leisure', totalCents: 1500, mineCents: 0 }] },
      ])
      expect((await ben.get(`${money}/stats?from=2026-12&to=2026-12`)).body.months[0].mineCents).toBe(1500)

      expect((await ada.get(`${money}/stats?from=2023-12&to=2026-12`)).status).toBe(400) // 37 months
      expect((await ada.get(`${money}/stats?from=2024-01&to=2026-12`)).status).toBe(200) // 36
      expect((await ada.get(`${money}/stats?from=2026-12&to=2026-10`)).status).toBe(400)
      expect((await (await home()).ada.get(`${money}/stats?from=2026-10&to=2026-12`)).status).toBe(404)
   })
})

describe('receipts', () => {
   const photo = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#f4f1ea' } }).png().toBuffer()
   const files = async () => (await readdir(receiptDir)).sort()

   it('who entered it adds, replaces and removes the photo; everyone in the household can see it, nobody else', async () => {
      const { money, ada, join, expense } = await home()
      const ben = await join('Ben')
      const created = (await expense(ada, { split: equal(ada, ben) })).body
      expect(created.receiptUrl).toBeNull()
      const before = await files()
      const url = `${money}/expenses/${created.id}/receipt`

      // A long till receipt keeps its shape (fitted inside 1600 px, not cropped).
      const added = await request(app).put(url).set(H).set('Cookie', ada.cookie).attach('image', await photo(400, 2400), { filename: 'r.png', contentType: 'image/png' })
      expect(added.status).toBe(200)
      expect(added.body.receiptUrl).toMatch(new RegExp(`^${money}/expenses/${created.id}/receipt\\?v=`))
      const stored = (await files()).filter((f) => !before.includes(f))
      expect(stored).toHaveLength(1)
      expect(await sharp(path.join(receiptDir, stored[0] ?? '')).metadata()).toMatchObject({ format: 'webp', width: 267, height: 1600 })

      const seen = await ben.get(added.body.receiptUrl).buffer(true)
      expect(seen.status).toBe(200)
      expect(seen.headers['content-type']).toBe('image/webp')
      expect(seen.headers['cache-control']).toBe('private, max-age=86400')
      // Not a public file, and not for other households or signed-out visitors.
      expect((await request(app).get(`/uploads/receipts/${stored[0]}`)).status).toBe(404)
      expect((await request(app).get(url)).status).toBe(401)
      const stranger = await home()
      expect((await stranger.ada.get(url)).status).toBe(404)

      // Ben didn't enter it: no changes.
      expect((await request(app).put(url).set(H).set('Cookie', ben.cookie).attach('image', await photo(50, 50), { filename: 'b.png', contentType: 'image/png' })).status).toBe(403)
      expect((await ben.del(url)).status).toBe(403)

      // Replacing removes the old file.
      const replaced = await request(app).put(url).set(H).set('Cookie', ada.cookie).attach('image', await photo(80, 60), { filename: 'r2.png', contentType: 'image/png' })
      expect(replaced.body.receiptUrl).not.toBe(added.body.receiptUrl)
      expect((await files()).filter((f) => !before.includes(f))).toHaveLength(1)
      expect(await files()).not.toContain(stored[0])

      const removed = await ada.del(url)
      expect(removed.body.receiptUrl).toBeNull()
      expect(await files()).toEqual(before)
      expect((await ben.get(url)).status).toBe(404)
   })

   it('refuses what isn’t a photo; deleting the expense or the household deletes the file', async () => {
      const { hid, money, ada, expense } = await home()
      const before = await files()
      const first = (await expense(ada, { split: equal(ada) })).body
      const second = (await expense(ada, { split: equal(ada) })).body
      const put = (id: string, data: Buffer, type: string) => request(app).put(`${money}/expenses/${id}/receipt`).set(H).set('Cookie', ada.cookie).attach('image', data, { filename: 'x', contentType: type })
      expect((await put(first.id, Buffer.from('not a picture'), 'text/plain')).status).toBe(400)
      expect((await put(first.id, Buffer.from('not a picture'), 'image/png')).status).toBe(400)
      expect(await files()).toEqual(before)

      await put(first.id, await photo(40, 40), 'image/png')
      await put(second.id, await photo(40, 40), 'image/png')
      expect(await files()).toHaveLength(before.length + 2)
      expect((await ada.del(`${money}/expenses/${first.id}`)).status).toBe(204)
      expect(await files()).toHaveLength(before.length + 1)
      expect((await ada.del(`/api/households/${hid}`)).status).toBe(204)
      expect(await files()).toEqual(before)
   })

   it('a photo that lost a race with another change answers 409 and leaves no file behind', async () => {
      const { money, ada, expense } = await home()
      const { id } = (await expense(ada, { split: equal(ada) })).body
      const before = await files()
      const original = Expense.findOneAndUpdate.bind(Expense)
      // Someone else's photo lands between reading the expense and saving this one.
      const spy = vi.spyOn(Expense, 'findOneAndUpdate').mockImplementationOnce(((...args: Parameters<typeof original>) => {
         return (async () => {
            await Expense.collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: { receiptFile: 'someone-else.webp' } })
            return original(...args)
         })()
      }) as unknown as typeof Expense.findOneAndUpdate)
      const image = await photo(40, 40)
      let res: request.Response
      try {
         res = await request(app).put(`${money}/expenses/${id}/receipt`).set(H).set('Cookie', ada.cookie).attach('image', image, { filename: 'x.png', contentType: 'image/png' })
      } finally {
         spy.mockRestore()
      }
      expect(res.status).toBe(409)
      expect(await files()).toEqual(before)
      expect((await Expense.findById(id).lean())?.receiptFile).toBe('someone-else.webp')
   })
})

describe('recurring expenses', () => {
   it('one due today is added right away and marked; the list shows when it comes next; live update', async () => {
      const { hid, money, ada, join } = await home()
      const ben = await join('Ben')
      const res = await ada.post(`${money}/recurring`, recurringBody(ada, {}, { split: equal(ada, ben) }))
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({
         title: 'Netflix',
         amountCents: 1799,
         schedule: { unit: 'month', interval: 1, startDate: '2026-12-13', endDate: null },
         nextDue: '2027-01-13',
         shares: [
            { memberId: ada.mid, cents: 900 },
            { memberId: ben.mid, cents: 899 },
         ],
      })
      expect(notified(hid)).toBe(true)
      const [added] = (await ada.get(`${money}?from=2026-12&to=2026-12`)).body.expenses
      expect(added).toMatchObject({ title: 'Netflix', date: '2026-12-13', amountCents: 1799, recurringId: res.body.id, createdBy: ada.mid })
      expect((await ben.get(`${money}/recurring`)).body.recurring).toMatchObject([{ id: res.body.id, nextDue: '2027-01-13' }])
      // Recurring expenses don't push (plan): they would arrive every month.
      await settled()
      expect(to(ben)).toHaveLength(0)
   })

   it('a first payment in the past starts from today: missed dates aren’t added', async () => {
      const { money, ada } = await home()
      const res = await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2026-01-31' }))
      expect(res.body.nextDue).toBe('2026-12-31')
      expect(await addedDates(res.body.id)).toEqual([])
   })

   it('the worker adds what is due, once, even when two runs overlap; then moves on', async () => {
      const { money, ada } = await home()
      const { id } = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).body
      await runAt('2026-12-31T22:30:00Z') // 23:30 in Berlin: not yet
      expect(await addedDates(id)).toEqual([])
      const runs = await Promise.all([runAt('2026-12-31T23:30:00Z'), runAt('2026-12-31T23:30:00Z')])
      expect(runs.map((r) => r.failed)).toEqual([0, 0])
      await runAt('2027-01-01T12:00:00Z')
      expect(await addedDates(id)).toEqual(['2027-01-01'])
      expect((await ada.get(`${money}/recurring`)).body.recurring[0].nextDue).toBe('2027-02-01')
   })

   it('after the worker was down it catches up, at most 12 at a time; the end stops it', async () => {
      const { money, ada } = await home()
      const weekly = (await ada.post(`${money}/recurring`, recurringBody(ada, { unit: 'week', startDate: '2026-12-20' }))).body.id
      const yearly = (await ada.post(`${money}/recurring`, recurringBody(ada, { unit: 'year', startDate: '2027-01-01' }))).body.id
      const ending = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2026-12-31', endDate: '2027-02-27' }))).body.id
      await runAt('2027-01-10T12:00:00Z')
      expect(await addedDates(weekly)).toEqual(['2026-12-20', '2026-12-27', '2027-01-03', '2027-01-10'])
      expect(await addedDates(yearly)).toEqual(['2027-01-01'])
      await runAt('2027-12-01T12:00:00Z')
      expect(await addedDates(weekly)).toHaveLength(16) // 4 + 12; the rest next run
      expect(await addedDates(ending)).toEqual(['2026-12-31', '2027-01-31']) // 28 February is after the end
      await runAt('2027-12-01T12:15:00Z')
      expect(await addedDates(weekly)).toHaveLength(28)
      const list = (await ada.get(`${money}/recurring`)).body.recurring as { id: string; nextDue: string | null }[]
      // Ended ones come last.
      expect(list.map((r) => [r.id, r.nextDue])).toEqual([
         [weekly, '2027-07-04'], // 28th date 27 June: the worker catches up over a few runs,
         [yearly, '2028-01-01'],
         [ending, null],
      ])
   })

   it('due dates follow the time zone of who set it up', async () => {
      const { money, ada } = await home()
      const membership = await Membership.findById(ada.mid)
      await User.updateOne({ _id: membership?.userId }, { timezone: 'America/New_York' })
      const { id } = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).body
      await runAt('2027-01-01T03:00:00Z') // 22:00 on 31 December in New York
      expect(await addedDates(id)).toEqual([])
      await runAt('2027-01-01T05:30:00Z')
      expect(await addedDates(id)).toEqual(['2027-01-01'])
   })

   it('edits apply from today on, never twice for one day; stopping keeps what was added', async () => {
      const { money, ada } = await home()
      const { id } = (await ada.post(`${money}/recurring`, recurringBody(ada))).body
      const edited = await ada.put(`${money}/recurring/${id}`, recurringBody(ada, {}, { amountCents: 1999 }))
      expect(edited.status).toBe(200)
      expect(edited.body).toMatchObject({ amountCents: 1999, nextDue: '2027-01-13' })
      expect(edited.body.editedAt).toBe(NOW.toISOString())
      expect(await addedDates(id)).toEqual(['2026-12-13'])
      await runAt('2027-01-13T12:00:00Z')
      expect((await Expense.find({ recurringId: id }).sort({ date: 1 }).lean()).map((e) => e.amountCents)).toEqual([1799, 1999])
      expect((await ada.del(`${money}/recurring/${id}`)).status).toBe(204)
      expect(await RecurringExpense.countDocuments({ _id: id })).toBe(0)
      expect(await addedDates(id)).toHaveLength(2)
   })

   it('who set it up and admins change it; other members get 403, strangers 404', async () => {
      const { money, ada, join, hid } = await home()
      const ben = await join('Ben')
      const cy = await join('Cy', 'admin')
      const { id } = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).body
      expect((await ben.put(`${money}/recurring/${id}`, recurringBody(ada, { startDate: '2027-01-01' }))).status).toBe(403)
      expect((await ben.del(`${money}/recurring/${id}`)).status).toBe(403)
      expect((await cy.put(`${money}/recurring/${id}`, recurringBody(ada, { startDate: '2027-01-01' }, { title: 'Disney+' }))).status).toBe(200)
      const stranger = await signedInUser(app, 'Eve')
      const eve = as(stranger.cookie)
      const otherHome = (await eve.post('/api/households', { name: 'Elsewhere' })).body.id as string
      expect((await eve.get(`/api/households/${hid}/money/recurring`)).status).toBe(404)
      expect((await eve.del(`/api/households/${otherHome}/money/recurring/${id}`)).status).toBe(404)
      expect((await cy.del(`${money}/recurring/${id}`)).status).toBe(204)
   })

   it('someone leaving ends the ones they pay or share in; the others go on', async () => {
      const { hid, money, ada, join } = await home()
      const ben = await join('Ben')
      const shared = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }, { title: 'Rent', split: equal(ada, ben) }))).body.id
      const paidByBen = (await ben.post(`${money}/recurring`, recurringBody(ben, { startDate: '2027-01-01' }, { title: 'Internet', split: equal(ada, ben) }))).body.id
      const adaOnly = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).body.id
      notices.mockClear()
      expect((await ben.post(`/api/households/${hid}/leave`)).status).toBe(204)
      expect(notified(hid)).toBe(true)
      const list = (await ada.get(`${money}/recurring`)).body.recurring as { id: string; nextDue: string | null }[]
      expect(Object.fromEntries(list.map((r) => [r.id, r.nextDue]))).toEqual({ [shared]: null, [paidByBen]: null, [adaOnly]: '2027-01-01' })
      await runAt('2027-01-01T12:00:00Z')
      expect([await addedDates(shared), await addedDates(paidByBen), await addedDates(adaOnly)]).toEqual([[], [], ['2027-01-01']])
      // Saving it unchanged can't bring Ben back; without him it starts again.
      expect((await ada.put(`${money}/recurring/${shared}`, recurringBody(ada, { startDate: '2027-01-01' }, { title: 'Rent', split: equal(ada, ben) }))).status).toBe(400)
      expect((await ada.put(`${money}/recurring/${paidByBen}`, recurringBody(ben, { startDate: '2027-01-01' }, { title: 'Internet', split: equal(ada) }))).status).toBe(400)
      const restarted = await ada.put(`${money}/recurring/${shared}`, recurringBody(ada, { startDate: '2027-01-01' }, { title: 'Rent' }))
      expect(restarted.status).toBe(200)
      expect(restarted.body.nextDue).toBe('2027-01-01')
      const stored = await RecurringExpense.findById(shared).lean()
      expect([stored?.payerId.toString(), stored?.split.people.map((p) => p.memberId.toString())]).toEqual([ada.mid, [ada.mid]])
   })

   it('someone leaving while it is being saved: it ends instead of charging them', async () => {
      const { money, ada, join } = await home()
      const ben = await join('Ben')
      const { id } = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }, { split: equal(ada, ben) }))).body
      const original = RecurringExpense.prototype.save
      // Ben's membership goes after the check of who is in the household, before the edit is stored.
      const spy = vi.spyOn(RecurringExpense.prototype, 'save').mockImplementationOnce(async function (this: InstanceType<typeof RecurringExpense>) {
         await Membership.deleteOne({ _id: ben.mid })
         return original.call(this)
      })
      let res: request.Response
      try {
         res = await ada.put(`${money}/recurring/${id}`, recurringBody(ada, { startDate: '2027-01-01' }, { split: equal(ada, ben) }))
      } finally {
         spy.mockRestore()
      }
      expect(res.status).toBe(200)
      expect(res.body.nextDue).toBeNull()
      expect((await RecurringExpense.findById(id).lean())?.nextDue).toBeNull()
   })

   it('one broken entry doesn’t stop the others', async () => {
      const { money, ada } = await home()
      const broken = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }, { title: 'Broken' }))).body.id
      const fine = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).body.id
      await RecurringExpense.updateOne({ _id: broken }, { timezone: 'Not/A_Zone' })
      const failures: string[] = []
      const run = await runRecurringExpenses({ now: new Date('2027-01-01T12:00:00Z'), log: (message) => failures.push(message) })
      expect(run.failed).toBeGreaterThanOrEqual(1)
      expect(failures).toContain('recurring expense failed')
      expect(await addedDates(broken)).toEqual([])
      expect(await addedDates(fine)).toEqual(['2027-01-01'])
   })

   it('the worker doesn’t move on an entry edited after it was read', async () => {
      const { money, ada } = await home()
      const { id } = (await ada.post(`${money}/recurring`, recurringBody(ada, { startDate: '2027-01-01' }))).body
      const stale = await RecurringExpense.findById(id).lean()
      if (!stale) throw new Error('missing')
      // An edit lands between the worker's read and its move: every 3 months from 1 February.
      await ada.put(`${money}/recurring/${id}`, recurringBody(ada, { startDate: '2027-02-01', interval: 3 }))
      await addDueExpenses(stale, new Date('2027-01-01T12:00:00Z'))
      const now = await RecurringExpense.findById(id).lean()
      expect([now?.nextIndex, now?.nextDue]).toEqual([0, '2027-02-01'])
   })

   it('validates the input', async () => {
      const { hid, money, ada, profile } = await home()
      const bad = async (schedule: Partial<Record<string, unknown>>, body: Partial<Record<string, unknown>> = {}) => (await ada.post(`${money}/recurring`, recurringBody(ada, schedule, body))).status
      expect(await bad({ interval: 0 })).toBe(400)
      expect(await bad({ interval: 13 })).toBe(400)
      expect(await bad({ unit: 'day' })).toBe(400)
      expect(await bad({ startDate: '2027-02-30' })).toBe(400)
      expect(await bad({ endDate: '2026-12-12' })).toBe(400)
      expect(await bad({}, { date: '2026-12-13' })).toBe(400)
      expect(await bad({}, { payerId: await profile() })).toBe(400)
      expect(await bad({}, { split: { mode: 'exact', people: [{ memberId: ada.mid, cents: 1 }] } })).toBe(400)
      expect(await bad({ unit: 'year', interval: 12, endDate: '2026-12-13' })).toBe(201)
      expect(await RecurringExpense.countDocuments({ householdId: hid })).toBe(1)
   })
})
