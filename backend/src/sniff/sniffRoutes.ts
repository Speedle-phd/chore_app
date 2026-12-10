import { Router, type Request, type RequestHandler } from 'express'
import { z } from 'zod'
import { UnauthorizedError } from '../errors'
import type { MembershipType } from '../models/membershipModel'
import type { SniffService } from './sniffService'

const me = (req: Request): MembershipType => {
   if (!req.membership) throw new UnauthorizedError('Not signed in')
   return req.membership
}
const sniffSchema = z.object({ memberId: z.string().max(64) }).strict()

/** Mounted under /api/households/:hid/sniff (membership checked). `limit` (per account) guards sending. */
export function createSniffRoutes(sniff: SniffService, limit: RequestHandler) {
   const router = Router({ mergeParams: true })

   router.get('/', async (req, res) => {
      res.json(await sniff.targets(me(req), new Date()))
   })
   router.post('/', limit, async (req, res) => {
      res.json(await sniff.sniff(me(req), sniffSchema.parse(req.body).memberId, new Date()))
   })

   return router
}
