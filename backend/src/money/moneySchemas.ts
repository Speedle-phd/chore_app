import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { MAX_AMOUNT_CENTS, MONEY_CATEGORIES, SPLIT_MODES } from '../domain/money'
import { MAX_INTERVAL, REPEAT_UNITS } from '../domain/moneyRecurring'

const objectId = z.string().refine(isValidObjectId, 'Invalid id.')
const cents = z.number().int('Amounts are in whole cents.').min(1, 'Enter an amount.').max(MAX_AMOUNT_CENTS, 'That amount is too large.')
const day = z.iso.date('Pick a date.')

/** What an expense and a recurring expense share: everything but the date. */
const expenseFields = {
   title: z.string().trim().min(1, 'What was it for?').max(100),
   amountCents: cents,
   category: z.enum(MONEY_CATEGORIES),
   payerId: objectId,
   split: z
      .object({
         mode: z.enum(SPLIT_MODES),
         people: z
            .array(
               z
                  .object({
                     memberId: objectId,
                     weight: z.number().int().optional(),
                     cents: z.number().int().optional(),
                  })
                  .strict(),
            )
            .max(50),
      })
      .strict(),
}

export const expenseInputSchema = z.object({ ...expenseFields, date: day }).strict()
export type ExpenseInput = z.infer<typeof expenseInputSchema>

/** "Every `interval` weeks/months/years from `startDate`", optionally until `endDate` (inclusive). */
export const recurringInputSchema = z
   .object({
      ...expenseFields,
      schedule: z
         .object({
            unit: z.enum(REPEAT_UNITS),
            interval: z.number().int().min(1, `Repeat every 1 to ${MAX_INTERVAL}.`).max(MAX_INTERVAL, `Repeat every 1 to ${MAX_INTERVAL}.`),
            startDate: day,
            endDate: day.nullable().default(null),
         })
         .strict()
         .refine((s) => s.endDate === null || s.endDate >= s.startDate, { message: 'The end can’t be before the first payment.', path: ['endDate'] }),
   })
   .strict()
export type RecurringInput = z.infer<typeof recurringInputSchema>

export const paymentInputSchema = z
   .object({
      fromId: objectId,
      toId: objectId,
      amountCents: cents,
      date: day,
      note: z.string().trim().max(100).default(''),
   })
   .strict()
   .refine((p) => p.fromId !== p.toId, { message: 'Pick two different people.', path: ['toId'] })
export type PaymentInput = z.infer<typeof paymentInputSchema>

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM.')
const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))

/** Statistics for the months `from`–`to`, at most 3 years. */
export const statsQuerySchema = z
   .object({ from: month, to: month })
   .refine((q) => q.from <= q.to, { message: '"from" must not be after "to".', path: ['from'] })
   .refine((q) => monthIndex(q.to) - monthIndex(q.from) < 36, { message: 'At most 36 months at once.', path: ['from'] })

/** Entries of these months (`YYYY-MM`, inclusive); balances always cover everything. */
export const listQuerySchema = z
   .object({ from: month, to: month })
   .refine((q) => q.from <= q.to, { message: '"from" must not be after "to".', path: ['from'] })
