import { Router, type Request } from 'express'
import { z } from 'zod'
import { isPushEndpoint } from '../domain/push'
import { UnauthorizedError } from '../errors'
import type { PushService } from './pushService'

/** What `PushSubscription.toJSON()` gives in the browser (keys are base64url). */
const subscriptionSchema = z.object({
   endpoint: z.string().max(1000).refine(isPushEndpoint, 'This browser’s push service isn’t supported.'),
   keys: z.object({
      p256dh: z.string().regex(/^[\w-]{20,200}$/, 'Invalid subscription key.'),
      auth: z.string().regex(/^[\w-]{8,100}$/, 'Invalid subscription key.'),
   }),
})

const userIdOf = (req: Request) => {
   if (!req.auth) throw new UnauthorizedError('Not signed in')
   return req.auth.userId
}

/** Mounted at /api/account/push behind requireSession: this account's devices. */
export function createPushRoutes(push: PushService) {
   const router = Router()

   /** The server's public VAPID key; null = push isn't set up on this server. */
   router.get('/key', (_req, res) => {
      res.json(push.key())
   })
   router.get('/subscriptions', async (req, res) => {
      res.json(await push.list(userIdOf(req)))
   })
   router.post('/subscriptions', async (req, res) => {
      const input = subscriptionSchema.parse(req.body)
      res.status(201).json(await push.subscribe(userIdOf(req), input, req.get('user-agent') ?? ''))
   })
   router.delete('/subscriptions/:id', async (req, res) => {
      await push.remove(userIdOf(req), String(req.params.id))
      res.status(204).end()
   })
   /** One notification to all of my devices. */
   router.post('/test', async (req, res) => {
      res.json(
         await push.deliver(
            [userIdOf(req)],
            { title: 'Hearth', body: 'Notifications work on this device.', url: '/account', tag: 'test' },
            { ttlSeconds: 60 * 60 },
         ),
      )
   })

   return router
}
