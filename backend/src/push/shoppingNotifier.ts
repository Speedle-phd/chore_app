import type { Types } from 'mongoose'
import { shoppingMessage } from '../domain/notify'
import { Household } from '../models/householdModel'
import { Membership, type MembershipType } from '../models/membershipModel'
import { ShoppingItem, ShoppingList } from '../models/shoppingModels'
import { User } from '../models/userModel'
import { notifyAccounts } from './notifyMembers'
import type { PushService } from './pushService'

/** A shopping notice that arrives later than this is no longer news. App choice. */
const TTL_SECONDS = 6 * 60 * 60

type Bundle = { householdId: Types.ObjectId; listId: Types.ObjectId; adder: Types.ObjectId; itemIds: Set<string> }

/**
 * "Anna added 5 items to Groceries" (PWA phase 6): additions are collected per list and person;
 * the first one starts the bundle, which is sent `delayMs` later to everyone else in the
 * household. Kept in memory (one backend process, see HANDOFF): a restart drops open bundles.
 */
export function createShoppingNotifier(deps: { push: PushService; delayMs: number; log: (message: string, extra?: object) => void }) {
   const bundles = new Map<string, Bundle>()

   async function send(bundle: Bundle) {
      // Only what is still there and still to buy: something added by mistake and removed again isn't news.
      const [list, items, adder, household] = await Promise.all([
         ShoppingList.findOne({ _id: bundle.listId, householdId: bundle.householdId }).select('name').lean(),
         ShoppingItem.find({ _id: { $in: [...bundle.itemIds] }, listId: bundle.listId, checked: false }).sort({ createdAt: 1 }).select('name').lean(),
         User.findById(bundle.adder).select('fname').lean(),
         Household.findById(bundle.householdId).select('name').lean(),
      ])
      if (!list || !household || !items.length) return
      const recipients = await Membership.find({ householdId: bundle.householdId, userId: { $type: 'objectId', $ne: bundle.adder } }).select('userId').lean()
      await notifyAccounts(deps.push, {
         userIds: recipients.flatMap((m) => (m.userId ? [m.userId] : [])),
         kind: 'shopping',
         householdName: household.name,
         message: (householdName) => ({
            ...shoppingMessage({ from: adder?.fname ?? 'Someone', listName: list.name, names: items.map((i) => i.name), householdName }),
            url: `/shopping-list?list=${bundle.listId.toString()}&household=${bundle.householdId.toString()}`,
            // Its own notification: a newer bundle must not hide this one's items.
            tag: `shop-${bundle.listId.toString()}-${Date.now().toString(36)}`,
         }),
         ttlSeconds: TTL_SECONDS,
      })
   }

   return {
      /** Items `me` just put on the list (not straight into the basket). */
      added(me: MembershipType, listId: Types.ObjectId, items: { _id: Types.ObjectId; checked: boolean }[]) {
         const open = items.filter((i) => !i.checked)
         if (!deps.push.configured || !me.userId || !open.length) return
         const key = `${listId.toString()}|${me.userId.toString()}`
         const existing = bundles.get(key)
         if (existing) {
            for (const i of open) existing.itemIds.add(i._id.toString())
            return
         }
         const bundle: Bundle = { householdId: me.householdId, listId, adder: me.userId, itemIds: new Set(open.map((i) => i._id.toString())) }
         bundles.set(key, bundle)
         const timer = setTimeout(() => {
            bundles.delete(key)
            send(bundle).catch((error: unknown) => deps.log('shopping notification failed', { listId: listId.toString(), error: String(error) }))
         }, deps.delayMs)
         timer.unref()
      },
   }
}

export type ShoppingNotifier = ReturnType<typeof createShoppingNotifier>
