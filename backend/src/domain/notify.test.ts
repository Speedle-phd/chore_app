import { describe, expect, it } from 'vitest'
import { boardMessage, chatMessage, dailyMessage, newlyOnTurn, notificationSettings, shoppingMessage, turnMessage, wants } from './notify'

describe('notification settings', () => {
   it('every kind is on until switched off', () => {
      expect(notificationSettings(undefined)).toEqual({ sniff: true, shopping: true, turns: true, daily: true, chat: true, board: true, money: true, emailDigest: true })
      expect(notificationSettings({ shopping: false, daily: null })).toEqual({ sniff: true, shopping: false, turns: true, daily: true, chat: true, board: true, money: true, emailDigest: true })
      expect(wants({ turns: false }, 'turns')).toBe(false)
      expect(wants(null, 'turns')).toBe(true)
   })
})

describe('shoppingMessage', () => {
   it('names one item', () => {
      expect(shoppingMessage({ from: 'Anna', listName: 'Groceries', names: ['Milk'], householdName: null })).toEqual({ title: 'Anna added Milk to Groceries', body: '' })
   })

   it('counts several and shows the first three', () => {
      expect(shoppingMessage({ from: 'Anna', listName: 'Groceries', names: ['Milk', 'Eggs', 'Bread', 'Butter', 'Salt'], householdName: null })).toEqual({
         title: 'Anna added 5 items to Groceries',
         body: 'Milk, Eggs, Bread +2',
      })
      expect(shoppingMessage({ from: 'Anna', listName: 'DIY', names: ['Nails', 'Glue'], householdName: 'WG' }).body).toBe('Nails, Glue · WG')
      expect(shoppingMessage({ from: 'Anna', listName: 'DIY', names: ['Nails'], householdName: 'WG' }).body).toBe('WG')
   })
})

describe('newlyOnTurn', () => {
   it.each([
      ['a new chore: everyone on it but me', [], ['me', 'ben', 'cleo'], ['ben', 'cleo']],
      ['rotation moves on', ['ann'], ['ben'], ['ben']],
      ['the same people again (each of them, next date)', ['ann', 'ben'], ['ben', 'ann'], []],
      ['someone added in an edit', ['ann'], ['ann', 'ben'], ['ben']],
      ['the turn comes to me by my own action', ['ann'], ['me'], []],
      ['nothing open any more', ['ann'], [], []],
   ])('%s', (_case, before, after, expected) => {
      expect(newlyOnTurn(before, after, 'me')).toEqual(expected)
   })
})

describe('turnMessage', () => {
   const today = '2026-12-11' // a Friday
   it.each([
      ['2026-12-11', 'Due today'],
      ['2026-12-12', 'Due tomorrow'],
      ['2026-12-15', 'Due Tue 15 Dec'],
      ['2026-12-08', 'Overdue since Tue 8 Dec'],
   ])('due %s → %s', (due, body) => {
      expect(turnMessage({ title: 'Bathroom', due, today, householdName: null })).toEqual({ title: 'It’s your turn: Bathroom', body })
   })

   it('names the household when given', () => {
      expect(turnMessage({ title: 'Bathroom', due: today, today, householdName: 'WG' }).body).toBe('Due today · WG')
   })
})

describe('dailyMessage', () => {
   it('says nothing when nothing is due', () => {
      expect(dailyMessage({ today: [], overdue: [], reminders: [] })).toBeNull()
   })

   it('counts chores, overdue first in the list', () => {
      expect(dailyMessage({ today: ['Dishes', 'Bins'], overdue: ['Bathroom'], reminders: [] })).toEqual({
         title: '2 chores today, 1 overdue',
         body: 'Bathroom, Dishes, Bins',
      })
      expect(dailyMessage({ today: ['Dishes'], overdue: [], reminders: [] })?.title).toBe('1 chore today')
      expect(dailyMessage({ today: [], overdue: ['A', 'B'], reminders: [] })?.title).toBe('2 overdue chores')
   })

   it('adds reminders on their own line', () => {
      expect(
         dailyMessage({
            today: ['Dishes'],
            overdue: [],
            reminders: [
               { title: 'Oma', leadDays: 1, age: 83 },
               { title: 'Dentist', leadDays: 0, age: null },
            ],
         }),
      ).toEqual({ title: '1 chore today', body: 'Dishes\nTomorrow: Oma (83), Today: Dentist' })
      expect(dailyMessage({ today: [], overdue: [], reminders: [{ title: 'Ben’s birthday', leadDays: 7, age: null }] })).toEqual({
         title: 'Coming up',
         body: 'In 7 days: Ben’s birthday',
      })
   })
})

describe('chat message', () => {
   it('one person: their name, the latest message and how many more', () => {
      expect(chatMessage({ authors: ['Ada'], latest: { from: 'Ada', text: 'See you at 7' }, unread: 1, householdName: null })).toEqual({ title: 'Ada', body: 'See you at 7' })
      expect(chatMessage({ authors: ['Ada'], latest: { from: 'Ada', text: 'See you at 7' }, unread: 3, householdName: null })).toEqual({ title: 'Ada', body: 'See you at 7 (+2 more)' })
   })

   it('several people: who wrote the latest one; the household when you are in several', () => {
      expect(chatMessage({ authors: ['Ben', 'Ada'], latest: { from: 'Ben', text: 'Me too' }, unread: 2, householdName: 'Home' })).toEqual({ title: 'Ben, Ada', body: 'Ben: Me too (+1 more) · Home' })
      expect(chatMessage({ authors: ['D', 'C', 'B', 'A'], latest: { from: 'D', text: 'x' }, unread: 4, householdName: null }).title).toBe('D, C, B +1')
   })

   it('long or multi-line text is shortened to one line', () => {
      const body = chatMessage({ authors: ['Ada'], latest: { from: 'Ada', text: `Line one\n\nline two ${'a'.repeat(200)}` }, unread: 1, householdName: null }).body
      expect(body.startsWith('Line one line two aaa')).toBe(true)
      expect(body).toHaveLength(120)
      expect(body.endsWith('…')).toBe(true)
   })
})

describe('board message', () => {
   it('a note shows its text, a poll its question', () => {
      expect(boardMessage({ from: 'Ada', kind: 'note', text: 'Plumber comes Friday', householdName: null })).toEqual({ title: 'Ada posted a note', body: 'Plumber comes Friday' })
      expect(boardMessage({ from: 'Ada', kind: 'poll', text: 'Pizza or pasta?', householdName: 'Home' })).toEqual({ title: 'Ada started a poll', body: 'Pizza or pasta? · Home' })
   })
})
