import { Router, type Request } from 'express'
import { ForbiddenError, UnauthorizedError } from '../errors'
import { recipeImageUpload } from '../middleware/recipeImageUpload'
import type { MembershipType } from '../models/membershipModel'
import { expenseInputSchema, listQuerySchema, paymentInputSchema, recurringInputSchema, statsQuerySchema } from './moneySchemas'
import type { MoneyService } from './moneyService'

/** Accounts only (user decision): profiles have no login, so this only guards against a future change. */
const me = (req: Request): MembershipType => {
   if (!req.membership) throw new UnauthorizedError('Not signed in')
   if (!req.membership.userId) throw new ForbiddenError('Only accounts can use household money.')
   return req.membership
}
const param = (req: Request, name: string) => String(req.params[name])

/** Mounted under /api/households/:hid/money (membership checked). */
export function createMoneyRoutes(money: MoneyService) {
   const router = Router({ mergeParams: true })

   router.get('/', async (req, res) => {
      res.json(await money.overview(me(req), listQuerySchema.parse(req.query)))
   })
   router.get('/stats', async (req, res) => {
      res.json(await money.stats(me(req), statsQuerySchema.parse(req.query)))
   })
   router.post('/expenses', async (req, res) => {
      res.status(201).json(await money.createExpense(me(req), expenseInputSchema.parse(req.body)))
   })
   router.put('/expenses/:id', async (req, res) => {
      res.json(await money.updateExpense(me(req), param(req, 'id'), expenseInputSchema.parse(req.body), new Date()))
   })
   router.delete('/expenses/:id', async (req, res) => {
      await money.removeExpense(me(req), param(req, 'id'))
      res.status(204).end()
   })
   router.put('/expenses/:id/receipt', recipeImageUpload, async (req, res) => {
      if (!req.file) throw new Error('upload middleware let a request without a file through')
      res.json(await money.setReceipt(me(req), param(req, 'id'), req.file.buffer))
   })
   router.delete('/expenses/:id/receipt', async (req, res) => {
      res.json(await money.removeReceipt(me(req), param(req, 'id')))
   })
   router.get('/expenses/:id/receipt', async (req, res) => {
      const file = await money.receiptPath(me(req), param(req, 'id'))
      // Private: only this browser may keep it; the URL's version changes with every new photo.
      res.set('Cache-Control', 'private, max-age=86400').type('image/webp').sendFile(file)
   })
   router.get('/recurring', async (req, res) => {
      res.json(await money.listRecurring(me(req)))
   })
   router.post('/recurring', async (req, res) => {
      res.status(201).json(await money.createRecurring(me(req), recurringInputSchema.parse(req.body), new Date()))
   })
   router.put('/recurring/:id', async (req, res) => {
      res.json(await money.updateRecurring(me(req), param(req, 'id'), recurringInputSchema.parse(req.body), new Date()))
   })
   router.delete('/recurring/:id', async (req, res) => {
      await money.removeRecurring(me(req), param(req, 'id'))
      res.status(204).end()
   })
   router.post('/payments', async (req, res) => {
      res.status(201).json(await money.createPayment(me(req), paymentInputSchema.parse(req.body)))
   })
   router.put('/payments/:id', async (req, res) => {
      res.json(await money.updatePayment(me(req), param(req, 'id'), paymentInputSchema.parse(req.body), new Date()))
   })
   router.delete('/payments/:id', async (req, res) => {
      await money.removePayment(me(req), param(req, 'id'))
      res.status(204).end()
   })

   return router
}
