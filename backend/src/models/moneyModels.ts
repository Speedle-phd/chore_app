import { Schema, model, Types } from 'mongoose'
import type { HydratedDocument, InferSchemaType } from 'mongoose'
import { MONEY_CATEGORIES, SPLIT_MODES } from '../domain/money'
import { REPEAT_UNITS } from '../domain/moneyRecurring'

const shareSchema = new Schema(
   {
      memberId: { type: Types.ObjectId, ref: 'Membership', required: true },
      cents: { type: Number, required: true },
   },
   { _id: false },
)

const splitPersonSchema = new Schema(
   {
      memberId: { type: Types.ObjectId, ref: 'Membership', required: true },
      /** "shares" only. */
      weight: { type: Number, default: null },
      /** "exact" only. */
      cents: { type: Number, default: null },
   },
   { _id: false },
)

/** Who paid how much for whom (plan docs/plans/household-money.md). All amounts in cents. */
const expenseSchema = new Schema(
   {
      householdId: { type: Types.ObjectId, ref: 'Household', required: true },
      /** Who entered it (may edit it, like admins and owners). */
      createdBy: { type: Types.ObjectId, ref: 'Membership', required: true },
      payerId: { type: Types.ObjectId, ref: 'Membership', required: true },
      title: { type: String, required: true, trim: true, maxlength: 100 },
      amountCents: { type: Number, required: true },
      category: { type: String, enum: MONEY_CATEGORIES, required: true },
      /** The day it was paid, `YYYY-MM-DD`; months in the statistics follow it. */
      date: { type: String, required: true },
      /** The split as entered, so it can be edited again. */
      split: {
         type: new Schema(
            {
               mode: { type: String, enum: SPLIT_MODES, required: true },
               people: { type: [splitPersonSchema], default: [] },
            },
            { _id: false },
         ),
         required: true,
      },
      /** The split worked out when saving; always adds up to `amountCents`. Balances use only these. */
      shares: { type: [shareSchema], default: [] },
      /** Added by the worker from this recurring expense (null = entered by hand). */
      recurringId: { type: Types.ObjectId, ref: 'RecurringExpense', default: null },
      /** Receipt photo: a file name in RECEIPT_UPLOAD_DIR (never a public URL). */
      receiptFile: { type: String, default: null },
      editedAt: { type: Date, default: null },
   },
   { timestamps: true },
)
expenseSchema.index({ householdId: 1, date: -1, createdAt: -1 })
// One expense per recurring entry and due date: the worker can retry or run twice without doubles.
expenseSchema.index({ recurringId: 1, date: 1 }, { unique: true, partialFilterExpression: { recurringId: { $type: 'objectId' } } })

/**
 * A recurring expense ("Netflix, monthly on the 1st"): a template the worker turns into an expense
 * on each due date (user decision 2026-12-13: added automatically).
 */
const recurringSchema = new Schema(
   {
      householdId: { type: Types.ObjectId, ref: 'Household', required: true },
      createdBy: { type: Types.ObjectId, ref: 'Membership', required: true },
      payerId: { type: Types.ObjectId, ref: 'Membership', required: true },
      title: { type: String, required: true, trim: true, maxlength: 100 },
      amountCents: { type: Number, required: true },
      category: { type: String, enum: MONEY_CATEGORIES, required: true },
      split: {
         type: new Schema(
            {
               mode: { type: String, enum: SPLIT_MODES, required: true },
               people: { type: [splitPersonSchema], default: [] },
            },
            { _id: false },
         ),
         required: true,
      },
      shares: { type: [shareSchema], default: [] },
      schedule: {
         type: new Schema(
            {
               unit: { type: String, enum: REPEAT_UNITS, required: true },
               interval: { type: Number, required: true },
               startDate: { type: String, required: true },
               endDate: { type: String, default: null },
            },
            { _id: false },
         ),
         required: true,
      },
      /** Due dates are reckoned in this zone (whoever set it up, at the time). */
      timezone: { type: String, required: true },
      /** The next due date and its number in the schedule; null once it has ended. */
      nextIndex: { type: Number, default: null },
      nextDue: { type: String, default: null },
      editedAt: { type: Date, default: null },
   },
   { timestamps: true },
)
recurringSchema.index({ householdId: 1, createdAt: 1 })
recurringSchema.index({ nextDue: 1 })

/** Money handed from one person to another to settle up ("Ben paid Ada €20"). */
const paymentSchema = new Schema(
   {
      householdId: { type: Types.ObjectId, ref: 'Household', required: true },
      createdBy: { type: Types.ObjectId, ref: 'Membership', required: true },
      fromId: { type: Types.ObjectId, ref: 'Membership', required: true },
      toId: { type: Types.ObjectId, ref: 'Membership', required: true },
      amountCents: { type: Number, required: true },
      date: { type: String, required: true },
      note: { type: String, trim: true, maxlength: 100, default: '' },
      editedAt: { type: Date, default: null },
   },
   { timestamps: true },
)
paymentSchema.index({ householdId: 1, date: -1, createdAt: -1 })

export type ExpenseType = HydratedDocument<InferSchemaType<typeof expenseSchema>>
export const Expense = model('Expense', expenseSchema)
export type RecurringExpenseType = HydratedDocument<InferSchemaType<typeof recurringSchema>>
export const RecurringExpense = model('RecurringExpense', recurringSchema)
export type MoneyPaymentType = HydratedDocument<InferSchemaType<typeof paymentSchema>>
export const MoneyPayment = model('MoneyPayment', paymentSchema)
