import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { MAX_AMOUNT_CENTS, MONEY_CATEGORIES, SPLIT_MODES } from '../domain/money'

const objectId = z.string().refine(isValidObjectId, 'Invalid id.')
const cents = z.number().int('Amounts are in whole cents.').min(1, 'Enter an amount.').max(MAX_AMOUNT_CENTS, 'That amount is too large.')
const day = z.iso.date('Pick a date.')

export const expenseInputSchema = z
   .object({
      title: z.string().trim().min(1, 'What was it for?').max(100),
      amountCents: cents,
      category: z.enum(MONEY_CATEGORIES),
      date: day,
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
   })
   .strict()
export type ExpenseInput = z.infer<typeof expenseInputSchema>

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

/** Entries of these months (`YYYY-MM`, inclusive); balances always cover everything. */
export const listQuerySchema = z
   .object({
      from: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM.'),
      to: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM.'),
   })
   .refine((q) => q.from <= q.to, { message: '"from" must not be after "to".', path: ['from'] })
