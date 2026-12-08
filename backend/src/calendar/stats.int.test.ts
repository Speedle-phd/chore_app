import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app'
import { loadEnv } from '../config/env'
import { Membership } from '../models/membershipModel'
import { useTestDatabase } from '../test/db'
import { signedInUser } from '../test/users'
import { createCalendarService } from './calendarService'
import { createStatsService } from './statsService'

useTestDatabase()

const TZ = 'Europe/Berlin'
const NOW = new Date('2026-03-25T11:00:00Z')

let app: ReturnType<typeof createApp>
beforeAll(() => {
   vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-19T09:00:00Z') })
   app = createApp(
      loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'set-by-useTestDatabase', MAILER_KEY: 'k'.repeat(32), AVATAR_UPLOAD_DIR: 'unused' }),
      {
         sendMail: async () => undefined,
         isBreached: async () => false,
         rateLimits: { login: 1000, email: 1000, token: 1000, search: 1000 },
      },
   )
})
afterAll(() => vi.useRealTimers())

const H = { 'X-Requested-With': 'fetch' }
const as = (cookie: string) => ({
   get: (url: string, query: Record<string, string> = {}) => request(app).get(url).query(query).set('Cookie', cookie),
   post: (url: string, body: object) => request(app).post(url).set(H).set('Cookie', cookie).send(body),
   patch: (url: string, body: object) => request(app).patch(url).set(H).set('Cookie', cookie).send(body),
   put: (url: string, body: object) => request(app).put(url).set(H).set('Cookie', cookie).send(body),
   delete: (url: string) => request(app).delete(url).set(H).set('Cookie', cookie),
})
const status = (items: string, id: string, key: string) => `${items}/${id}/occurrences/${encodeURIComponent(key)}/status`
const at = (iso: string) => vi.setSystemTime(new Date(iso))

type MemberRow = {
   memberId: string
   points: number
   done: number
   onTime: number
   skipped: number
   missed: number
   share: number | null
   streak: { current: number; best: number } | null
   badges: { id: string }[] | null
}

describe('statistics', () => {
   let base: string
   let ada: { mid: string; as: ReturnType<typeof as> }
   let ben: { mid: string; as: ReturnType<typeof as> }

   beforeAll(async () => {
      // The household is founded on 19 March; chores from the 20th.
      at('2026-03-19T09:00:00Z')
      const owner = await signedInUser(app, 'Ada')
      const hid: string = (await as(owner.cookie).post('/api/households', { name: 'Home' })).body.id
      base = `/api/households/${hid}`
      ada = { mid: (await Membership.findOne({ householdId: hid, userId: owner.user._id }))?.id as string, as: as(owner.cookie) }
      const benUser = await signedInUser(app, 'Ben')
      ben = { mid: (await Membership.create({ householdId: hid, userId: benUser.user._id, role: 'member' })).id as string, as: as(benUser.cookie) }
      const items = `${base}/calendar-items`
      const chore = (over: object) =>
         ada.as.post(items, { kind: 'chore', allDay: false, timezone: TZ, ...over }).then((r) => r.body as { id: string })
      const dishes = await chore({ title: 'Dishes', start: '2026-03-20T19:00', end: '2026-03-20T19:30', rrule: 'FREQ=DAILY', memberIds: [ada.mid], chore: { effort: 2 } })
      const tidy = await chore({ title: 'Tidy', start: '2026-03-21T10:00', end: '2026-03-21T11:00', memberIds: [ada.mid, ben.mid], chore: { effort: 1, assignmentMode: 'everyone' } })

      at('2026-03-20T18:10:00Z') // on time (due 18:30Z)
      await ada.as.post(status(items, dishes.id, '2026-03-20T19:00'), { status: 'done' })
      at('2026-03-21T09:30:00Z')
      await ada.as.post(status(items, tidy.id, '2026-03-21T10:00'), { status: 'done' })
      at('2026-03-21T21:00:00Z') // late (due 18:30Z), still the 21st in Berlin
      await ada.as.post(status(items, dishes.id, '2026-03-21T19:00'), { status: 'done' })
      at('2026-03-22T18:00:00Z') // Ben stands in for Ada
      await ben.as.post(status(items, dishes.id, '2026-03-22T19:00'), { status: 'done' })
      at('2026-03-23T08:00:00Z')
      await ada.as.post(status(items, dishes.id, '2026-03-23T19:00'), { status: 'skipped' })
      at(NOW.toISOString()) // 24 March: nobody did the dishes → missed
   })

   const week = { from: '2026-03-20', to: '2026-03-26', tz: TZ }

   it('counts points, on time, missed, fair share and the chore table', async () => {
      const res = await ada.as.get(`${base}/stats`, week)
      expect(res.status).toBe(200)
      // On time: Ada on the 20th, Ada's Tidy, Ben on the 22nd; Ada was late on the 21st.
      expect(res.body.totals).toEqual({ done: 4, onTime: 3, points: 7, skipped: 1, missed: 2, onTimeRate: 0.75 })
      const byId = new Map<string, MemberRow>(res.body.members.map((m: MemberRow) => [m.memberId, m]))
      expect(byId.get(ada.mid)).toMatchObject({ points: 5, done: 3, onTime: 2, skipped: 1, missed: 1 })
      expect(byId.get(ben.mid)).toMatchObject({ points: 2, done: 1, onTime: 1, missed: 1 })
      expect(byId.get(ada.mid)?.share).toBeCloseTo(5 / 7)
      expect(res.body.fairShare).toBe(0.5)
      expect(res.body.chores.map((c: { title: string; done: number; topMemberId: string }) => [c.title, c.done, c.topMemberId])).toEqual([
         ['Dishes', 3, ada.mid],
         ['Tidy', 1, ada.mid],
      ])
      expect(res.body.bucket).toBe('day')
      expect(res.body.series.map((p: { points: number }) => p.points)).toEqual([2, 3, 2, 0, 0, 0])
   })

   it('streaks and badges (all-time)', async () => {
      const res = await ada.as.get(`${base}/stats`, week)
      const byId = new Map<string, MemberRow>(res.body.members.map((m: MemberRow) => [m.memberId, m]))
      // Ada did chores on the 20th and 21st; nothing since the 22nd → current streak 0.
      expect(byId.get(ada.mid)?.streak).toEqual({ current: 0, best: 2 })
      expect(byId.get(ada.mid)?.badges?.map((b) => b.id)).toEqual(['first'])
      expect(byId.get(ben.mid)?.badges?.map((b) => b.id)).toEqual(['first'])
      expect(res.body.badgeCatalog.length).toBeGreaterThan(5)
   })

   it('badge progress per member (all-time counts)', async () => {
      const res = await ada.as.get(`${base}/stats`, week)
      const progress = (mid: string) =>
         Object.fromEntries(
            (res.body.members.find((m: MemberRow) => m.memberId === mid).progress as { id: string; value: number; goal: number }[]).map((p) => [
               p.id,
               `${p.value}/${p.goal}`,
            ]),
         )
      expect(progress(ada.mid)).toMatchObject({ first: '1/1', ten: '3/10', punctual: '2/20', standin: '0/5', week: '0/7' })
      expect(progress(ben.mid)).toMatchObject({ first: '1/1', ten: '1/10', standin: '1/5' })
   })

   it('member overview: figures, rank, own activity and latest completions', async () => {
      const res = await ben.as.get(`${base}/stats/members/${ada.mid}`, week)
      expect(res.status).toBe(200)
      expect(res.body.member).toMatchObject({ memberId: ada.mid, points: 5, done: 3, onTime: 2, skipped: 1, missed: 1 })
      expect([res.body.rank, res.body.ranked]).toEqual([1, 2])
      // Ada's points only: 2 on the 20th, Tidy 1 + Dishes 2 on the 21st; Ben's 22nd isn't hers.
      expect(res.body.series.map((p: { points: number }) => p.points)).toEqual([2, 3, 0, 0, 0, 0])
      expect(res.body.recent.map((c: { title: string; status: string; date: string }) => [c.title, c.status, c.date])).toEqual([
         ['Dishes', 'skipped', '2026-03-23'],
         ['Dishes', 'done', '2026-03-21'],
         ['Tidy', 'done', '2026-03-21'],
         ['Dishes', 'done', '2026-03-20'],
      ])
      expect((await ada.as.get(`${base}/stats/members/${ben.mid}`, week)).body.rank).toBe(2)
   })

   it('member overview: unknown member or stranger → 404', async () => {
      expect((await ada.as.get(`${base}/stats/members/000000000000000000000000`, week)).status).toBe(404)
      expect((await ada.as.get(`${base}/stats/members/nope`, week)).status).toBe(404)
      const stranger = await signedInUser(app, 'Stranger')
      expect((await as(stranger.cookie).get(`${base}/stats/members/${ada.mid}`, week)).status).toBe(404)
   })

   it('owners/admins switch the playful parts off; members can’t', async () => {
      expect((await ben.as.patch(`${base}/motivation`, { badges: false })).status).toBe(403)
      expect((await ada.as.patch(`${base}/motivation`, {})).status).toBe(400)
      const res = await ada.as.patch(`${base}/motivation`, { badges: false, streaks: false })
      expect(res.status).toBe(200)
      expect(res.body.motivation).toEqual({ leaderboard: true, badges: false, streaks: false, rewards: true, sniff: true })
      const stats = (await ben.as.get(`${base}/stats`, week)).body
      expect(stats.motivation).toEqual({ leaderboard: true, badges: false, streaks: false })
      expect(stats.members.every((m: MemberRow) => m.badges === null && m.streak === null)).toBe(true)
      expect(stats.badgeCatalog).toEqual([])
      expect(stats.members.every((m: { progress: unknown }) => m.progress === null)).toBe(true)
      await ada.as.patch(`${base}/motivation`, { leaderboard: false })
      expect((await ben.as.get(`${base}/stats/members/${ada.mid}`, week)).body.rank).toBeNull()
      await ada.as.patch(`${base}/motivation`, { badges: true, streaks: true, leaderboard: true })
   })

   it.each([
      ['from after to', { from: '2026-03-26', to: '2026-03-20', tz: TZ }],
      ['more than a year', { from: '2025-01-01', to: '2026-03-20', tz: TZ }],
      ['not a date', { from: 'yesterday', to: '2026-03-20', tz: TZ }],
   ])('rejects %s', async (_name, query) => {
      expect((await ada.as.get(`${base}/stats`, query)).status).toBe(400)
   })

   it('is a 404 for strangers', async () => {
      const stranger = await signedInUser(app, 'Stranger')
      expect((await as(stranger.cookie).get(`${base}/stats`, week)).status).toBe(404)
   })
})

describe('statistics stay current after every kind of change (history is cached per chore)', () => {
   it('matches a freshly computed answer after each write', async () => {
      at('2026-03-19T09:00:00Z')
      const owner = await signedInUser(app, 'Cleo')
      const hid: string = (await as(owner.cookie).post('/api/households', { name: 'Cached' })).body.id
      const base = `/api/households/${hid}`
      const items = `${base}/calendar-items`
      const me = (await Membership.findOne({ householdId: hid, userId: owner.user._id }))!
      const mid = me.id as string
      const cleo = as(owner.cookie)
      const dishesInput = { kind: 'chore', allDay: false, timezone: TZ, title: 'Dishes', start: '2026-03-20T19:00', end: '2026-03-20T19:30', rrule: 'FREQ=DAILY', memberIds: [mid], chore: { effort: 2 } }
      const dishes: string = (await cleo.post(items, dishesInput)).body.id
      const bins: string = (await cleo.post(items, { kind: 'chore', allDay: true, timezone: TZ, title: 'Bins', start: '2026-03-21', end: '2026-03-22', rrule: 'FREQ=WEEKLY', memberIds: [mid], chore: { effort: 3 } })).body.id
      const week = { from: '2026-03-20', to: '2026-03-27', tz: TZ }
      // The clock is frozen in these tests; real writes are at least a millisecond apart (see the cache's fingerprint).
      let tick = 0
      const later = () => at(new Date(NOW.getTime() + ++tick * 1000).toISOString())

      /** The app's (cached) statistics, member overview and reward balance against a service with no cache. */
      const same = async (step: string) => {
         later()
         const fresh = createStatsService(createCalendarService())
         const now = new Date()
         const stats = (await cleo.get(`${base}/stats`, week)).body
         expect(stats, step).toEqual(JSON.parse(JSON.stringify(await fresh.stats(me, week, now))))
         const member = (await cleo.get(`${base}/stats/members/${mid}`, week)).body
         expect(member, step).toEqual(JSON.parse(JSON.stringify(await fresh.member(me, mid, week, now))))
         const earned = (await cleo.get(`${base}/rewards`)).body.balances[mid].earned
         expect(earned, step).toBe((await fresh.earned(me, [mid], now)).get(mid))
         return { points: stats.totals.points as number, earned: earned as number, badges: stats.members[0].badges.length as number }
      }

      expect(await same('nothing done yet')).toMatchObject({ points: 0, earned: 0 })
      await cleo.post(status(items, dishes, '2026-03-20T19:00'), { status: 'done' })
      await cleo.post(status(items, bins, '2026-03-21'), { status: 'done' })
      expect(await same('two done')).toMatchObject({ points: 5, earned: 5, badges: 1 })
      await cleo.post(status(items, dishes, '2026-03-20T19:00'), { status: 'open' })
      expect(await same('one undone')).toMatchObject({ points: 3, earned: 3 })
      await cleo.post(status(items, dishes, '2026-03-22T19:00'), { status: 'done' })
      await cleo.put(`${items}/${dishes}`, { ...dishesInput, chore: { effort: 5 } })
      expect(await same('effort changed')).toMatchObject({ points: 8, earned: 8 })
      // Completed occurrences can't be moved: move an open one, then mark it done at its new time.
      const moved = await cleo.patch(`${items}/${dishes}/occurrences/${encodeURIComponent('2026-03-24T19:00')}`, { start: '2026-03-25T08:00:00+01:00' })
      expect(moved.status).toBe(204)
      expect(await same('occurrence moved')).toMatchObject({ points: 8, earned: 8 })
      await cleo.post(status(items, dishes, '2026-03-24T19:00'), { status: 'done' })
      expect(await same('moved one done')).toMatchObject({ points: 13, earned: 13 })
      expect((await cleo.delete(`${items}/${bins}`)).status).toBe(204)
      expect(await same('chore deleted')).toMatchObject({ points: 10, earned: 10 })
   })
})
