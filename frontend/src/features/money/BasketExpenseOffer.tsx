import { useState } from 'react'
import { Wallet, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Member } from '@/features/households/householdsApi'
import { ExpenseDialog } from './ExpenseDialog'

/**
 * Shown after the shopping basket is cleared (plan household-money.md, phase 2): one tap opens
 * the expense dialog filled in with the list's name, Groceries, today, me as payer and every
 * account split equally. Only the amount is left to type.
 */
export function BasketExpenseOffer({ householdId, listName, members, onDone }: { householdId: string; listName: string; members: Member[]; onDone: () => void }) {
   const [open, setOpen] = useState(false)
   const me = members.find((m) => m.isMe)
   if (!me) return null
   // Accounts only (profiles don't take part in household money), me first.
   const people = [me, ...members.filter((m) => m.kind === 'account' && !m.isMe)].map((m) => ({ id: m.id, member: m }))

   return (
      <div className='flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-card px-4 py-3'>
         <Wallet className='size-4 shrink-0 text-primary' aria-hidden />
         <p className='min-w-0 flex-1 text-sm'>
            <span className='font-medium'>Paid for this shop?</span> <span className='text-muted-foreground'>Add it as an expense and Hearth splits it.</span>
         </p>
         <Button size='sm' onClick={() => setOpen(true)}>
            Add as expense
         </Button>
         <Button variant='ghost' size='icon-sm' aria-label='No thanks' onClick={onDone}>
            <X />
         </Button>
         {open && (
            <ExpenseDialog
               householdId={householdId}
               people={people}
               meId={me.id}
               expense={null}
               draft={{ title: listName, category: 'groceries' }}
               onSaved={onDone}
               onClose={() => setOpen(false)}
            />
         )}
      </div>
   )
}
