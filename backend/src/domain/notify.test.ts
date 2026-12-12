import { describe, expect, it } from 'vitest'
import { dailyMessage, newlyOnTurn, notificationSettings, shoppingMessage, turnMessage, wants } from './notify'

describe('notification settings', () => {
   it('every kind is on until switched off', () => {
      expect(notificationSettings(undefined)).toEqual({ sniff: true, shopping: true, turns: true, daily: true, emailDigest: true })
      expect(notificationSettings({ shopping: false, daily: null })).toEqual({ sniff: true, shopping: false, turns: true, daily: true, emailDigest: true })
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
