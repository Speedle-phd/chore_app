import { useId, useMemo, useState } from 'react'
import { ArrowRight, HandCoins, MoreHorizontal, Pencil, Plus, Receipt, RefreshCw, Repeat, Trash2, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog'
import EmptyState from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { Household, Member } from '@/features/households/householdsApi'
import { Person } from '@/features/stats/parts'
import { cn } from '@/lib/utils'
import { CategoryIcon } from './CategoryIcon'
import { ExpenseDialog } from './ExpenseDialog'
import { CATEGORY_LABELS, dateLabel, entriesByMonth, euro, monthLabel, monthsBefore, repeatLabel, today } from './format'
import { useDeleteExpense, useDeletePayment, useDeleteRecurring, useMoney, useRecurring, type Expense, type Payment, type RecurringExpense, type Transfer } from './moneyApi'
import { PaymentDialog } from './PaymentDialog'

/** Months shown at first, and added by "Show earlier months". App choice. */
const MONTHS_PER_PAGE = 3

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

type Editing =
   | { kind: 'expense'; expense: Expense | null }
   | { kind: 'recurring'; recurring: RecurringExpense }
   | { kind: 'payment'; payment: Payment | null; suggestion?: Transfer }
   | null
type Deleting = { kind: 'expense'; item: Expense } | { kind: 'payment'; item: Payment } | { kind: 'recurring'; item: RecurringExpense } | null

const DELETED = { expense: 'Expense deleted', payment: 'Payment deleted', recurring: 'Recurring expense stopped' } as const

/** Money: balances, settling up, and the household's expenses and payments by month. */
export function MoneyView({ household, members, adding, onAdded }: { household: Household; members: Member[]; adding: boolean; onAdded: () => void }) {
   const id = useId()
   const thisMonth = today().slice(0, 7)
   const [pages, setPages] = useState(1)
   const range = { from: monthsBefore(thisMonth, pages * MONTHS_PER_PAGE - 1), to: '9999-12' }
   const overview = useMoney(household.id, range)
   const [editing, setEditing] = useState<Editing>(null)
   const [deleting, setDeleting] = useState<Deleting>(null)
   const deleteExpense = useDeleteExpense(household.id)
   const deletePayment = useDeletePayment(household.id)
   const deleteRecurring = useDeleteRecurring(household.id)
   const recurring = useRecurring(household.id)
   const me = members.find((m) => m.isMe)
   const member = (mid: string) => members.find((m) => m.id === mid)
   const name = (mid: string) => member(mid)?.fname ?? 'Former member'
   const data = overview.data
   const groups = useMemo(() => (data ? entriesByMonth(data.expenses, data.payments) : []), [data])

   if (overview.isPending) {
      return (
         <p role='status' className='py-10 text-center text-sm text-muted-foreground'>
            Loading money…
         </p>
      )
   }
   if (overview.isError || !me) {
      return (
         <EmptyState Icon={Wallet} title='Couldn’t load the money' description={overview.isError ? apiError(overview.error).message : 'Try again in a moment.'}>
            <Button variant='outline' onClick={() => void overview.refetch()}>
               <RefreshCw />
               Try again
            </Button>
         </EmptyState>
      )
   }
   const money = overview.data

   // Pickers: current accounts first (me first), then people who left but still have a balance.
   const pickable = [me.id, ...money.people.filter((p) => p !== me.id)]
   const leftWithBalance = money.balances.map((b) => b.memberId).filter((mid) => !money.people.includes(mid))
   const asPeople = (ids: string[]) => ids.map((mid) => ({ id: mid, member: member(mid) }))
   const expensePeople = (expense: Pick<Expense, 'payerId' | 'split'> | null) => {
      const extra = expense ? [expense.payerId, ...expense.split.people.map((p) => p.memberId)].filter((mid) => !pickable.includes(mid)) : []
      return asPeople([...pickable, ...new Set(extra)])
   }
   const paymentPeople = (payment: Payment | null) => {
      const extra = payment ? [payment.fromId, payment.toId].filter((mid) => !pickable.includes(mid) && !leftWithBalance.includes(mid)) : []
      return asPeople([...pickable, ...leftWithBalance, ...new Set(extra)])
   }
   const canChange = (entry: { createdBy: string }) => money.canChangeAll || entry.createdBy === me.id
   const myBalance = money.balances.find((b) => b.memberId === me.id)?.cents ?? 0
   const expenseOpen = adding || editing?.kind === 'expense' || editing?.kind === 'recurring'
   const editedRecurring = editing?.kind === 'recurring' ? editing.recurring : null

   const confirmDelete = () => {
      if (!deleting) return
      const done = { onSuccess: () => (toast.success(DELETED[deleting.kind]), setDeleting(null)), onError: (e: unknown) => toast.error(apiError(e).message) }
      if (deleting.kind === 'expense') deleteExpense.mutate(deleting.item.id, done)
      else if (deleting.kind === 'recurring') deleteRecurring.mutate(deleting.item.id, done)
      else deletePayment.mutate(deleting.item.id, done)
   }

   return (
      <div className='space-y-8'>
         <div className='grid gap-4 lg:grid-cols-2'>
            <section aria-labelledby={`${id}-balances`} className='space-y-3 rounded-2xl border bg-card p-5'>
               <h2 id={`${id}-balances`} className='text-base font-semibold'>
                  Balances
               </h2>
               <p className='text-2xl font-semibold tabular-nums'>
                  {myBalance > 0 ? `You get back ${euro(myBalance)}` : myBalance < 0 ? `You owe ${euro(-myBalance)}` : 'You’re even'}
               </p>
               {money.balances.length === 0 ? (
                  <p className='text-sm text-muted-foreground'>Everyone is settled.</p>
               ) : (
                  <ul className='divide-y'>
                     {money.balances.map((b) => (
                        <li key={b.memberId} className='flex items-center justify-between gap-3 py-2 text-sm'>
                           <Person member={member(b.memberId)} />
                           <span className={cn('shrink-0 tabular-nums', b.cents < 0 && 'text-muted-foreground')}>
                              {b.cents > 0 ? `gets back ${euro(b.cents)}` : `owes ${euro(-b.cents)}`}
                           </span>
                        </li>
                     ))}
                  </ul>
               )}
            </section>

            <section aria-labelledby={`${id}-settle`} className='space-y-3 rounded-2xl border bg-card p-5'>
               <div className='flex flex-wrap items-center justify-between gap-2'>
                  <h2 id={`${id}-settle`} className='text-base font-semibold'>
                     Settle up
                  </h2>
                  <Button variant='outline' size='sm' onClick={() => setEditing({ kind: 'payment', payment: null })}>
                     <HandCoins />
                     Record a payment
                  </Button>
               </div>
               {money.settleUp.length === 0 ? (
                  <p className='text-sm text-muted-foreground'>Nothing to settle.</p>
               ) : (
                  <>
                     <p className='text-sm text-muted-foreground'>These transfers settle everyone:</p>
                     <ul className='divide-y'>
                        {money.settleUp.map((t) => (
                           <li key={`${t.fromId}-${t.toId}`} className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm'>
                              <span className='flex min-w-0 items-center gap-2'>
                                 <span className='truncate font-medium'>{t.fromId === me.id ? 'You' : name(t.fromId)}</span>
                                 <ArrowRight className='size-4 shrink-0 text-muted-foreground' aria-label='pay' />
                                 <span className='truncate font-medium'>{t.toId === me.id ? 'you' : name(t.toId)}</span>
                                 <span className='tabular-nums'>{euro(t.cents)}</span>
                              </span>
                              <Button
                                 variant='ghost'
                                 size='sm'
                                 onClick={() => setEditing({ kind: 'payment', payment: null, suggestion: t })}
                                 aria-label={`Record that ${name(t.fromId)} paid ${name(t.toId)} ${euro(t.cents)}`}
                              >
                                 Mark as paid
                              </Button>
                           </li>
                        ))}
                     </ul>
                  </>
               )}
            </section>
         </div>

         {recurring.isError ? (
            <p role='alert' className='text-sm text-destructive'>
               Couldn’t load the recurring expenses: {apiError(recurring.error).message}{' '}
               <Button variant='link' size='sm' className='h-auto p-0' onClick={() => void recurring.refetch()}>
                  Try again
               </Button>
            </p>
         ) : (
            recurring.data &&
            recurring.data.length > 0 && (
               <section aria-labelledby={`${id}-recurring`} className='space-y-2'>
                  <h2 id={`${id}-recurring`} className='text-base font-semibold'>
                     Recurring
                  </h2>
                  <ul className='divide-y rounded-xl border bg-card'>
                     {recurring.data.map((r) => (
                        <RecurringRow
                           key={r.id}
                           recurring={r}
                           meId={me.id}
                           name={name}
                           canChange={canChange(r)}
                           onEdit={() => setEditing({ kind: 'recurring', recurring: r })}
                           onStop={() => setDeleting({ kind: 'recurring', item: r })}
                        />
                     ))}
                  </ul>
               </section>
            )
         )}

         <section aria-labelledby={`${id}-entries`} className='space-y-4'>
            <h2 id={`${id}-entries`} className='text-base font-semibold'>
               Expenses and payments
            </h2>
            {groups.length === 0 ? (
               <EmptyState Icon={Receipt} title='Nothing here yet' description='Add what someone paid for the household, and Hearth works out who owes whom.'>
                  <Button onClick={() => setEditing({ kind: 'expense', expense: null })}>
                     <Plus />
                     Add the first expense
                  </Button>
               </EmptyState>
            ) : (
               groups.map((group) => (
                  <section key={group.month} aria-labelledby={`${id}-${group.month}`} className='space-y-2'>
                     <h3 id={`${id}-${group.month}`} className='text-sm font-medium text-muted-foreground'>
                        {monthLabel(group.month)}
                     </h3>
                     <ul className='divide-y rounded-xl border bg-card'>
                        {group.entries.map((entry) =>
                           entry.kind === 'expense' ? (
                              <ExpenseRow
                                 key={entry.item.id}
                                 expense={entry.item}
                                 meId={me.id}
                                 name={name}
                                 canChange={canChange(entry.item)}
                                 onEdit={() => setEditing({ kind: 'expense', expense: entry.item })}
                                 onDelete={() => setDeleting({ kind: 'expense', item: entry.item })}
                              />
                           ) : (
                              <PaymentRow
                                 key={entry.item.id}
                                 payment={entry.item}
                                 name={(mid) => (mid === me.id ? 'You' : name(mid))}
                                 canChange={canChange(entry.item)}
                                 onEdit={() => setEditing({ kind: 'payment', payment: entry.item })}
                                 onDelete={() => setDeleting({ kind: 'payment', item: entry.item })}
                              />
                           ),
                        )}
                     </ul>
                  </section>
               ))
            )}
            <div className='flex justify-center'>
               <Button variant='outline' onClick={() => setPages((p) => p + 1)} disabled={overview.isFetching}>
                  {overview.isFetching ? 'Loading…' : `Show earlier months (from ${monthLabel(monthsBefore(thisMonth, (pages + 1) * MONTHS_PER_PAGE - 1))})`}
               </Button>
            </div>
         </section>

         {expenseOpen && (
            <ExpenseDialog
               householdId={household.id}
               // A recurring one charges people from now on: only current accounts (who left is dropped).
               people={editedRecurring ? asPeople(pickable) : expensePeople(editing?.kind === 'expense' ? editing.expense : null)}
               meId={me.id}
               expense={editing?.kind === 'expense' ? editing.expense : null}
               recurring={editedRecurring}
               onClose={() => {
                  setEditing(null)
                  onAdded()
               }}
            />
         )}
         {editing?.kind === 'payment' && (
            <PaymentDialog
               householdId={household.id}
               people={paymentPeople(editing.payment)}
               meId={me.id}
               payment={editing.payment}
               {...(editing.suggestion ? { suggestion: editing.suggestion } : {})}
               onClose={() => setEditing(null)}
            />
         )}
         <ConfirmDeleteDialog
            open={deleting !== null}
            onOpenChange={(open) => !open && setDeleting(null)}
            title={deleting?.kind === 'payment' ? 'Delete this payment?' : deleting?.kind === 'recurring' ? 'Stop this recurring expense?' : 'Delete this expense?'}
            description={
               deleting?.kind === 'expense'
                  ? `“${deleting.item.title}” (${euro(deleting.item.amountCents)}) is removed and the balances change for everyone in it.`
                  : deleting?.kind === 'recurring'
                    ? `“${deleting.item.title}” isn’t added any more. Expenses already added stay; delete them one by one if needed.`
                    : 'The balances change back as if it hadn’t been paid.'
            }
            {...(deleting?.kind === 'recurring' ? { confirmLabel: 'Stop' } : {})}
            isPending={deleteExpense.isPending || deletePayment.isPending || deleteRecurring.isPending}
            onConfirm={confirmDelete}
         />
      </div>
   )
}

function RowMenu({ label, onEdit, onDelete, deleteLabel = 'Delete' }: { label: string; onEdit: () => void; onDelete: () => void; deleteLabel?: string }) {
   return (
      <DropdownMenu>
         <DropdownMenuTrigger render={<Button variant='ghost' size='icon-sm' aria-label={`More for ${label}`} />}>
            <MoreHorizontal />
         </DropdownMenuTrigger>
         <DropdownMenuContent align='end'>
            <DropdownMenuItem onClick={onEdit}>
               <Pencil />
               Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant='destructive' onClick={onDelete}>
               <Trash2 />
               {deleteLabel}
            </DropdownMenuItem>
         </DropdownMenuContent>
      </DropdownMenu>
   )
}

function ExpenseRow({
   expense,
   meId,
   name,
   canChange,
   onEdit,
   onDelete,
}: {
   expense: Expense
   meId: string
   name: (mid: string) => string
   canChange: boolean
   onEdit: () => void
   onDelete: () => void
}) {
   const mine = expense.shares.find((s) => s.memberId === meId)?.cents ?? 0
   const payer = expense.payerId === meId ? 'You' : name(expense.payerId)
   const forWhom = expense.shares.filter((s) => s.cents > 0).map((s) => (s.memberId === meId ? 'you' : name(s.memberId)))
   return (
      <li className='flex items-start gap-3 px-4 py-3'>
         <CategoryIcon category={expense.category} className='mt-1' />
         <div className='min-w-0 flex-1'>
            <p className='flex flex-wrap items-baseline justify-between gap-x-3'>
               <span className='font-medium break-words'>{expense.title}</span>
               <span className='font-semibold tabular-nums'>{euro(expense.amountCents)}</span>
            </p>
            <p className='text-sm text-muted-foreground'>
               {payer} paid · {CATEGORY_LABELS[expense.category]} · {dayLabel(expense.date)}
               {expense.recurringId && (
                  <>
                     {' · '}
                     <Repeat className='inline size-3.5 align-[-2px]' aria-hidden /> Recurring
                  </>
               )}
            </p>
            <p className='text-sm text-muted-foreground'>
               For {forWhom.join(', ')}
               {mine > 0 && <> · your share {euro(mine)}</>}
            </p>
         </div>
         {expense.receiptUrl && <ReceiptButton title={expense.title} url={expense.receiptUrl} />}
         {canChange && <RowMenu label={`“${expense.title}”`} onEdit={onEdit} onDelete={onDelete} />}
      </li>
   )
}

function RecurringRow({
   recurring,
   meId,
   name,
   canChange,
   onEdit,
   onStop,
}: {
   recurring: RecurringExpense
   meId: string
   name: (mid: string) => string
   canChange: boolean
   onEdit: () => void
   onStop: () => void
}) {
   const { schedule, nextDue } = recurring
   const mine = recurring.shares.find((s) => s.memberId === meId)?.cents ?? 0
   const payer = recurring.payerId === meId ? 'You pay' : `${name(recurring.payerId)} pays`
   return (
      <li className='flex items-start gap-3 px-4 py-3'>
         <CategoryIcon category={recurring.category} className='mt-1' />
         <div className='min-w-0 flex-1'>
            <p className='flex flex-wrap items-baseline justify-between gap-x-3'>
               <span className='font-medium break-words'>{recurring.title}</span>
               <span className='font-semibold tabular-nums'>{euro(recurring.amountCents)}</span>
            </p>
            <p className='text-sm text-muted-foreground'>
               <Repeat className='inline size-3.5 align-[-2px]' aria-hidden /> {repeatLabel(schedule.unit, schedule.interval)} · {nextDue ? `next ${dateLabel(nextDue)}` : 'ended'}
               {nextDue && schedule.endDate && <> · until {dateLabel(schedule.endDate)}</>}
            </p>
            <p className='text-sm text-muted-foreground'>
               {payer} · {CATEGORY_LABELS[recurring.category]}
               {mine > 0 && <> · your share {euro(mine)}</>}
            </p>
         </div>
         {canChange && <RowMenu label={`“${recurring.title}”`} onEdit={onEdit} onDelete={onStop} deleteLabel='Stop' />}
      </li>
   )
}

function PaymentRow({ payment, name, canChange, onEdit, onDelete }: { payment: Payment; name: (mid: string) => string; canChange: boolean; onEdit: () => void; onDelete: () => void }) {
   const to = name(payment.toId)
   return (
      <li className='flex items-start gap-3 px-4 py-3'>
         <HandCoins className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden />
         <div className='min-w-0 flex-1'>
            <p className='flex flex-wrap items-baseline justify-between gap-x-3'>
               <span className='font-medium'>
                  {name(payment.fromId)} paid {to === 'You' ? 'you' : to}
               </span>
               <span className='font-semibold tabular-nums'>{euro(payment.amountCents)}</span>
            </p>
            <p className='text-sm text-muted-foreground'>
               Payment · {dayLabel(payment.date)}
               {payment.note && <> · {payment.note}</>}
            </p>
         </div>
         {canChange && <RowMenu label={`the payment of ${euro(payment.amountCents)}`} onEdit={onEdit} onDelete={onDelete} />}
      </li>
   )
}

/** Opens the receipt photo in a dialog (served only to people in the household). */
function ReceiptButton({ title, url }: { title: string; url: string }) {
   const [open, setOpen] = useState(false)
   return (
      <>
         <Button variant='ghost' size='icon-sm' aria-label={`Receipt for “${title}”`} onClick={() => setOpen(true)}>
            <Receipt />
         </Button>
         <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className='sm:max-w-lg'>
               <DialogHeader>
                  <DialogTitle>Receipt</DialogTitle>
                  <DialogDescription>{title}</DialogDescription>
               </DialogHeader>
               <img src={url} alt={`Receipt for “${title}”`} className='max-h-[70dvh] w-full rounded-lg border bg-muted object-contain' />
               <a href={url} target='_blank' rel='noopener noreferrer' className='text-sm font-medium text-primary underline-offset-4 hover:underline'>
                  Open full size<span className='sr-only'> (opens in a new tab)</span>
               </a>
            </DialogContent>
         </Dialog>
      </>
   )
}
