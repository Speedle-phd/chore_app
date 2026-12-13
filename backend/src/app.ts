import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import mongoose from 'mongoose'
import pino from 'pino'
import pinoHttp from 'pino-http'
import { CHAT_BUNDLE_MS, SHOPPING_BUNDLE_MS } from './domain/notify'
import { createBoardNotifier } from './push/boardNotifier'
import { createMoneyNotifier } from './push/moneyNotifier'
import { createMoneyService } from './money/moneyService'
import { createChatNotifier } from './push/chatNotifier'
import { createChatService } from './chat/chatService'
import { createPinboardService } from './pinboard/pinboardService'
import { createShoppingNotifier } from './push/shoppingNotifier'
import { createTurnNotifier } from './push/turnNotifier'
import type { Env } from './config/env'
import {
   createAuthRoutes,
   DEFAULT_RATE_LIMITS,
   limiter,
   type RateLimits,
} from './auth/authRoutes'
import { createAuthService } from './auth/authService'
import { createPasskeyRoutes } from './auth/passkeyRoutes'
import { createPasskeyService } from './auth/passkeys'
import { isBreachedPassword, type BreachCheck } from './auth/password'
import { createSessions, sessionConfig } from './auth/sessions'
import { createAccountRoutes, createUserSearchRoutes } from './account/accountRoutes'
import { createAccountService } from './account/accountService'
import { createCalendarService } from './calendar/calendarService'
import { createReminderService } from './reminders/reminderService'
import { createFeedRoutes } from './ical/icalRoutes'
import { createIcalService } from './ical/icalService'
import { createShoppingService } from './shopping/shoppingService'
import { createRecipeService } from './recipes/recipeService'
import { createHouseholdRoutes } from './households/householdRoutes'
import { createPackingService } from './packing/packingService'
import { createInvitationRoutes } from './invitations/invitationRoutes'
import { createInvitationService } from './invitations/invitationService'
import { createHouseholdService } from './households/householdService'
import { createGuestPageRoutes } from './guest/guestRoutes'
import { createGuestService } from './guest/guestService'
import { createMailer, type SendMail } from './mail/mailer'
import { csrfProtection } from './middleware/csrf'
import { errorHandler } from './middleware/errorHandler'
import { notFound } from './middleware/notFound'
import { createPushRoutes } from './push/pushRoutes'
import { createPushSender, type SendPush } from './push/pushSender'
import { createPushService } from './push/pushService'
import { createSniffService } from './sniff/sniffService'

export function corsOptions(env: Pick<Env, 'APP_URL'>) {
   return {
      origin: env.APP_URL,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
   }
}

/** Feed fetches per IP per 15 minutes; calendar services poll from shared addresses. App choice. */
const FEED_RATE_LIMIT = 300
/** Recipe imports per IP per 15 minutes: each one makes the server fetch another website. App choice. */
const IMPORT_RATE_LIMIT = 60
/** Guest page views per IP per 15 minutes (a guest reloading now and then). App choice. */
const GUEST_PAGE_RATE_LIMIT = 120
/**
 * Per account per 15 minutes. Storing a push device or sending a test notification: turning
 * notifications on now and then. Sniffing: the 30 s cooldown per person already allows plenty;
 * this caps the total. App choices.
 */
const PUSH_RATE_LIMITS = { devices: 30, sniff: 60 }

/** Replaceable collaborators (tests swap in fakes for email and the breach API). */
export type AppDeps = {
   sendMail?: SendMail
   isBreached?: BreachCheck
   rateLimits?: RateLimits
   /** Tests only: a smaller limit for the public guest page. */
   guestPageLimit?: number
   /** Tests only: addresses the recipe importer may fetch despite the SSRF rules (a local test server). */
   allowFetchAddress?: (address: string) => boolean
   /** Tests only: a fake Web Push sender (push then counts as set up, whatever the VAPID keys). */
   sendPush?: SendPush
   /** Tests only: smaller per-account limits for push devices/test sends and sniffs. */
   pushRateLimits?: typeof PUSH_RATE_LIMITS
   /** Tests only: a short shopping bundle instead of 2 minutes. */
   shoppingBundleMs?: number
   /** Tests only: a short chat bundle instead of a minute. */
   chatBundleMs?: number
}

/** Builds the HTTP app without starting a server or connecting to MongoDB (testable). */
export function createApp(env: Env, deps: AppDeps = {}) {
   const app = express()
   const sessions = createSessions(sessionConfig(env.COOKIE_SECURE))
   const sendMail = deps.sendMail ?? createMailer(env)
   const limits = deps.rateLimits ?? DEFAULT_RATE_LIMITS
   const auth = createAuthService({
      sendMail,
      isBreached: deps.isBreached ?? isBreachedPassword,
      appUrl: env.APP_URL,
   })

   if (env.TRUST_PROXY !== false) app.set('trust proxy', env.TRUST_PROXY)
   app.use(helmet())
   app.use(cors(corsOptions(env)))
   app.use(express.json({ limit: '100kb' }))
   // Session cookies must never reach the logs (request cookie, Set-Cookie on login/refresh).
   if (env.NODE_ENV !== 'test') {
      app.use(pinoHttp({ redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] }))
   }

   // 200 only when the database answers, so Compose health checks are meaningful.
   app.get('/api/health', (_req, res) => {
      const connected = mongoose.connection.readyState === 1
      res.status(connected ? 200 : 503).json({
         status: connected ? 'ok' : 'unavailable',
         timestamp: new Date().toISOString(),
         database: connected ? 'connected' : 'disconnected',
      })
   })

   app.use('/api', csrfProtection)
   const invitations = createInvitationService({
      sendMail,
      appUrl: env.APP_URL,
      avatarDir: env.AVATAR_UPLOAD_DIR,
   })

   const households = createHouseholdService({ avatarDir: env.AVATAR_UPLOAD_DIR, recipeDir: env.RECIPE_UPLOAD_DIR, receiptDir: env.RECEIPT_UPLOAD_DIR })
   const calendar = createCalendarService()
   const ical = createIcalService({ calendar, appUrl: env.APP_URL })
   const push = createPushService({
      sendPush: deps.sendPush ?? (env.vapid ? createPushSender(env.vapid) : null),
      publicKey: env.vapid?.publicKey ?? (deps.sendPush ? 'test-public-key' : null),
   })
   // Notifications are best effort: a failure is logged, the change that caused it still stands.
   const pushLog = pino({ name: 'push', enabled: env.NODE_ENV !== 'test' })
   const logPush = (message: string, extra?: object) => pushLog.warn(extra, message)
   const shoppingNotifier = createShoppingNotifier({ push, delayMs: deps.shoppingBundleMs ?? SHOPPING_BUNDLE_MS, log: logPush })
   const shopping = createShoppingService({ added: shoppingNotifier.added })
   const guest = createGuestService({ appUrl: env.APP_URL })
   const account = createAccountService({ households, sessions, avatarDir: env.AVATAR_UPLOAD_DIR })

   const appOrigin = new URL(env.APP_URL)
   const passkeys = createPasskeyService({
      rpID: env.RP_ID ?? appOrigin.hostname,
      rpName: env.RP_NAME,
      origin: appOrigin.origin,
      appUrl: env.APP_URL,
      sendMail,
   })

   app.use('/api/auth/passkeys', createPasskeyRoutes(passkeys, sessions, limits.login))
   app.use('/api/auth', createAuthRoutes(auth, sessions, limits))
   const pushLimits = deps.pushRateLimits ?? PUSH_RATE_LIMITS
   app.use('/api/account/push', sessions.requireSession, createPushRoutes(push, limiter(pushLimits.devices, { perAccount: true })))
   app.use('/api/account', sessions.requireSession, createAccountRoutes(account, sessions))
   app.use('/api/users', sessions.requireSession, createUserSearchRoutes(limits.search))
   app.use(
      '/api/households',
      sessions.requireSession,
      createHouseholdRoutes(
         households,
         invitations,
         calendar,
         createReminderService(calendar),
         ical,
         shopping,
         createRecipeService({ shopping, calendar, imageDir: env.RECIPE_UPLOAD_DIR, ...(deps.allowFetchAddress ? { allowFetchAddress: deps.allowFetchAddress } : {}) }),
         createPackingService({ shopping }),
         limiter(IMPORT_RATE_LIMIT),
         guest,
         createSniffService(push),
         limiter(pushLimits.sniff, { perAccount: true }),
         createTurnNotifier({ calendar, push, log: logPush }),
         createPinboardService({ posted: createBoardNotifier({ push, log: logPush }).posted }),
         createChatService({ sent: createChatNotifier({ push, delayMs: deps.chatBundleMs ?? CHAT_BUNDLE_MS, log: logPush }).sent }),
         createMoneyService({ receiptDir: env.RECEIPT_UPLOAD_DIR, added: createMoneyNotifier({ push, log: logPush }).added }),
      ),
   )
   // Calendar apps fetch subscribed feeds without a session; the secret link is the key.
   app.use('/api/ical', createFeedRoutes(ical, limiter(FEED_RATE_LIMIT)))
   // The guest page is public; the secret link is the key.
   app.use('/api/guest', createGuestPageRoutes(guest, limiter(deps.guestPageLimit ?? GUEST_PAGE_RATE_LIMIT)))
   app.use('/api/invitations', createInvitationRoutes(invitations, sessions.requireSession, limits.token))
   app.use('/uploads/avatars', express.static(env.AVATAR_UPLOAD_DIR))
   app.use('/uploads/recipes', express.static(env.RECIPE_UPLOAD_DIR))

   app.use(notFound)
   app.use(errorHandler)

   return app
}
