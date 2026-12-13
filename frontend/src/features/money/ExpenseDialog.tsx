import { useId, useState } from 'react'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DatePicker } from '@/components/ui/date-picker'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import FormAlert from '@/features/auth/FormAlert'
import { selectClass } from '@/features/calendar/styles'
import type { Member } from '@/features/households/householdsApi'
import { cn } from '@/lib/utils'
import {
   CATEGORY_LABELS,
   euro,
   euroInput,
   MAX_AMOUNT_CENTS,
   MAX_INTERVAL,
   MAX_WEIGHT,
   MONEY_CATEGORIES,
   parseEuro,
   previewSplit,
   REPEAT_UNITS,
   savedOrderFirst,
   today,
   unitWord,
   type MoneyCategory,
   type RepeatUnit,
   type SplitMode,
} from './format'
import { useReceipt, useSaveExpense, useSaveRecurring, type Expense, type ExpenseInput, type RecurringExpense } from './moneyApi'
import { ReceiptField, type ReceiptChoice } from './ReceiptField'

const MODES: { mode: SplitMode; label: string; hint: string }[] = [
   { mode: 'equal', label: 'Equally', hint: 'Everyone ticked pays the same.' },
   { mode: 'shares', label: 'By shares', hint: 'E.g. 2 and 1: the first pays twice as much.' },
   { mode: 'exact', label: 'Exact amounts', hint: 'Enter each part; they must add up to the total.' },
]

/** Prefilled values for a new expense, e.g. from clearing the shopping basket. */
export type ExpenseDraft = Partial<Pick<ExpenseInput, 'title' | 'category'>>

type Row = { memberId: string; on: boolean; weight: string; amount: string }

/**
 * Add or edit an expense: amount, what for, who paid, and how it's split. A new one can repeat
 * ("Netflix, monthly"): then it's saved as a recurring expense that Hearth adds on each due date.
 */
export function ExpenseDialog({
   householdId,
   people,
   meId,
   expense,
   recurring = null,
   draft,
   onSaved,
   onClose,
}: {
   householdId: string
   /** Who can be picked, in display order; may include people who left (on an old entry). */
   people: { id: string; member: Member | undefined }[]
   meId: string
   expense: Expense | null
   /** A recurring expense to edit (then `expense` is null). */
   recurring?: RecurringExpense | null
   draft?: ExpenseDraft
   /** After a successful save, before closing. */
   onSaved?: () => void
   onClose: () => void
}) {
   const id = useId()
   const saveExpense = useSaveExpense(householdId)
   const saveRecurring = useSaveRecurring(householdId)
   const editing = expense ?? recurring
   const [repeats, setRepeats] = useState(Boolean(recurring))
   const save = repeats ? saveRecurring : saveExpense
   const [title, setTitle] = useState(editing?.title ?? draft?.title ?? '')
   const [amountText, setAmountText] = useState(editing ? euroInput(editing.amountCents) : '')
   const [category, setCategory] = useState<MoneyCategory>(editing?.category ?? draft?.category ?? 'groceries')
   const [date, setDate] = useState(expense?.date ?? recurring?.schedule.startDate ?? today())
   const [unit, setUnit] = useState<RepeatUnit>(recurring?.schedule.unit ?? 'month')
   const [intervalText, setIntervalText] = useState(String(recurring?.schedule.interval ?? 1))
   const [endDate, setEndDate] = useState(recurring?.schedule.endDate ?? '')
   const [payerId, setPayerId] = useState(editing && people.some((p) => p.id === editing.payerId) ? editing.payerId : meId)
   const [mode, setMode] = useState<SplitMode>(editing?.split.mode ?? 'equal')
   const [rows, setRows] = useState<Row[]>(() =>
      savedOrderFirst(
         people,
         (editing?.split.people ?? []).map((s) => s.memberId),
      ).map((p) => {
         const saved = editing?.split.people.find((s) => s.memberId === p.id)
         return {
            memberId: p.id,
            on: editing ? Boolean(saved) : true,
            weight: String(saved?.weight ?? 1),
            amount: saved?.cents !== undefined ? euroInput(saved.cents) : '',
         }
      }),
   )
   const [tried, setTried] = useState(false)
   /** A recurring one only takes current accounts: who left was taken out (see MoneyView). */
   const someoneLeft = Boolean(recurring) && [recurring?.payerId, ...(recurring?.split.people.map((p) => p.memberId) ?? [])].some((mid) => !people.some((p) => p.id === mid))
   const [receipt, setReceipt] = useState<ReceiptChoice>({ kind: 'keep' })
   const upload = useReceipt(householdId)
   const busy = save.isPending || upload.isPending
   const interval = /^\d+$/.test(intervalText.trim()) ? Number(intervalText) : 0
   const intervalOk = interval >= 1 && interval <= MAX_INTERVAL
   const endOk = !endDate || endDate >= date

   const amountCents = parseEuro(amountText)
   const amountOk = amountCents !== null && amountCents >= 1 && amountCents <= MAX_AMOUNT_CENTS
   const chosen = rows.filter((r) => r.on)
   const splitPeople = chosen.map((r) => ({
      memberId: r.memberId,
      ...(mode === 'shares' ? { weight: /^\d+$/.test(r.weight.trim()) ? Number(r.weight) : 0 } : {}),
      ...(mode === 'exact' ? { cents: r.amount.trim() === '' ? 0 : (parseEuro(r.amount) ?? -1) } : {}),
   }))
   const parts = amountOk ? previewSplit(amountCents, mode, splitPeople) : null
   const exactSum = mode === 'exact' ? splitPeople.reduce((sum, p) => sum + Math.max(0, p.cents ?? 0), 0) : 0
   const badPart =
      mode === 'shares'
         ? splitPeople.some((p) => !p.weight || p.weight > MAX_WEIGHT)
         : mode === 'exact' && splitPeople.some((p) => (p.cents ?? 0) < 0)

   const titleError = tried && !title.trim() ? 'What was it for?' : null
   const intervalError = tried && repeats && !intervalOk ? `Repeat every 1 to ${MAX_INTERVAL}.` : null
   const endError = tried && repeats && !endOk ? 'The end can’t be before the first payment.' : null
   const amountError = tried && !amountOk ? 'Enter an amount, like 12,50.' : null
   const splitError = !tried
      ? null
      : chosen.length === 0
        ? 'Tick at least one person.'
        : badPart
          ? mode === 'shares'
             ? `Shares are whole numbers from 1 to ${MAX_WEIGHT}.`
             : 'Check the amounts.'
          : mode === 'exact' && amountOk && exactSum !== amountCents
            ? `The parts add up to ${euro(exactSum)}, not ${euro(amountCents)}.`
            : null

   const update = (memberId: string, change: Partial<Row>) => setRows((list) => list.map((r) => (r.memberId === memberId ? { ...r, ...change } : r)))
   const name = (memberId: string) => {
      const fname = people.find((p) => p.id === memberId)?.member?.fname ?? 'Former member'
      return memberId === meId ? `${fname} (me)` : fname
   }

   const submit = (e: React.FormEvent) => {
      e.preventDefault()
      setTried(true)
      if (!title.trim() || !amountOk || chosen.length === 0 || badPart || (mode === 'exact' && exactSum !== amountCents)) return
      const fields = { title: title.trim(), amountCents, category, payerId, split: { mode, people: splitPeople } }
      if (repeats) {
         if (!intervalOk || !endOk) return
         saveRecurring.mutate(
            { id: recurring?.id ?? null, input: { ...fields, schedule: { unit, interval, startDate: date, endDate: endDate || null } } },
            {
               onSuccess: () => {
                  toast.success(recurring ? 'Recurring expense saved' : 'Recurring expense added')
                  onSaved?.()
                  onClose()
               },
            },
         )
         return
      }
      saveExpense.mutate(
         { id: expense?.id ?? null, input: { ...fields, date } },
         {
            onSuccess: async (saved) => {
               // The photo goes up once the expense exists; if that fails the expense is still saved.
               const file = receipt.kind === 'file' ? receipt.file : receipt.kind === 'remove' && saved.receiptUrl ? null : undefined
               if (file !== undefined) {
                  try {
                     await upload.mutateAsync({ id: saved.id, file })
                  } catch (error) {
                     toast.error(`${expense ? 'Expense saved' : 'Expense added'}, but the receipt photo wasn’t: ${apiError(error).message}`)
                     onSaved?.()
                     onClose()
                     return
                  }
               }
               toast.success(expense ? 'Expense saved' : 'Expense added')
               onSaved?.()
               onClose()
            },
         },
      )
   }

   return (
      <Dialog open onOpenChange={(next) => !next && onClose()}>
         <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
            <DialogHeader>
               <DialogTitle>{recurring ? 'Edit recurring expense' : expense ? 'Edit expense' : 'New expense'}</DialogTitle>
               <DialogDescription>
                  {recurring
                     ? `Changes count from today on; expenses already added stay as they are.${recurring.nextDue === null ? ' It has ended: saving starts it again, unless its end date has passed.' : ''}`
                     : 'Who paid, and who it was for.'}
               </DialogDescription>
            </DialogHeader>
            <form id={`${id}-form`} onSubmit={submit} noValidate className='space-y-4'>
               {save.isError && <FormAlert tone='error' error={apiError(save.error)} />}
               {someoneLeft && (
                  <p className='rounded-lg bg-muted px-3 py-2 text-sm'>Someone who left the household was taken out of this one. Check who pays and the split before saving.</p>
               )}
               <div className='grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]'>
                  <div className='space-y-1.5'>
                     <label htmlFor={`${id}-title`} className='text-sm font-medium'>
                        What for
                     </label>
                     <Input
                        id={`${id}-title`}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        maxLength={100}
                        placeholder='e.g. Weekly shop'
                        aria-invalid={Boolean(titleError) || undefined}
                        aria-describedby={titleError ? `${id}-title-error` : undefined}
                        autoFocus={!editing && !draft?.title}
                     />
                     {titleError && (
                        <p id={`${id}-title-error`} className='text-xs text-destructive'>
                           {titleError}
                        </p>
                     )}
                  </div>
                  <div className='space-y-1.5'>
                     <label htmlFor={`${id}-amount`} className='text-sm font-medium'>
                        Amount (€)
                     </label>
                     <Input
                        id={`${id}-amount`}
                        inputMode='decimal'
                        value={amountText}
                        onChange={(e) => setAmountText(e.target.value)}
                        placeholder='0,00'
                        aria-invalid={Boolean(amountError) || undefined}
                        aria-describedby={amountError ? `${id}-amount-error` : undefined}
                        autoFocus={!editing && Boolean(draft?.title)}
                     />
                     {amountError && (
                        <p id={`${id}-amount-error`} className='text-xs text-destructive'>
                           {amountError}
                        </p>
                     )}
                  </div>
               </div>
               <div className='grid gap-4 sm:grid-cols-3'>
                  <div className='space-y-1.5'>
                     <label htmlFor={`${id}-category`} className='text-sm font-medium'>
                        Category
                     </label>
                     <select id={`${id}-category`} value={category} onChange={(e) => setCategory(e.target.value as MoneyCategory)} className={cn(selectClass, 'w-full')}>
                        {MONEY_CATEGORIES.map((c) => (
                           <option key={c} value={c}>
                              {CATEGORY_LABELS[c]}
                           </option>
                        ))}
                     </select>
                  </div>
                  <div className='space-y-1.5'>
                     <label htmlFor={`${id}-payer`} className='text-sm font-medium'>
                        Paid by
                     </label>
                     <select id={`${id}-payer`} value={payerId} onChange={(e) => setPayerId(e.target.value)} className={cn(selectClass, 'w-full')}>
                        {people.map((p) => (
                           <option key={p.id} value={p.id}>
                              {name(p.id)}
                           </option>
                        ))}
                     </select>
                  </div>
                  <div className='space-y-1.5'>
                     <span className='text-sm font-medium' aria-hidden>
                        {repeats ? 'First payment' : 'Date'}
                     </span>
                     <DatePicker value={date} onChange={(v) => v && setDate(v)} aria-label={repeats ? 'First payment' : 'Date'} className='w-full' />
                  </div>
               </div>

               {!expense && !recurring && (
                  <label className='flex min-h-9 w-fit cursor-pointer items-center gap-3 text-sm font-medium'>
                     <Checkbox checked={repeats} onCheckedChange={setRepeats} />
                     Repeats, like a subscription or rent
                  </label>
               )}
               {repeats && (
                  <fieldset className='space-y-3 rounded-xl border p-3'>
                     <legend className='px-1 text-sm font-medium'>How often</legend>
                     <div className='flex flex-wrap items-end gap-x-6 gap-y-3'>
                        <div className='space-y-1.5'>
                           <span className='text-sm' aria-hidden>
                              Every
                           </span>
                           <div className='flex items-center gap-2'>
                              <Input
                                 inputMode='numeric'
                                 value={intervalText}
                                 onChange={(e) => setIntervalText(e.target.value)}
                                 className='w-16 text-right'
                                 aria-label='Repeat every'
                                 aria-invalid={Boolean(intervalError) || undefined}
                                 aria-describedby={intervalError ? `${id}-interval-error` : undefined}
                              />
                              <select value={unit} onChange={(e) => setUnit(e.target.value as RepeatUnit)} aria-label='Repeat unit' className={cn(selectClass, 'w-auto')}>
                                 {REPEAT_UNITS.map((u) => (
                                    <option key={u} value={u}>
                                       {unitWord(u, intervalOk ? interval : 1)}
                                    </option>
                                 ))}
                              </select>
                           </div>
                        </div>
                        <div className='space-y-1.5'>
                           <span className='text-sm' aria-hidden>
                              Until (optional)
                           </span>
                           <div className='flex items-center gap-1'>
                              <DatePicker
                                 value={endDate}
                                 onChange={setEndDate}
                                 aria-label='Until (optional)'
                                 invalid={Boolean(endError)}
                                 aria-describedby={endError ? `${id}-end-error` : undefined}
                                 className='w-44'
                              />
                              {endDate && (
                                 <Button type='button' variant='ghost' size='sm' onClick={() => setEndDate('')}>
                                    No end
                                 </Button>
                              )}
                           </div>
                        </div>
                     </div>
                     {intervalError && (
                        <p id={`${id}-interval-error`} className='text-xs text-destructive'>
                           {intervalError}
                        </p>
                     )}
                     {endError && (
                        <p id={`${id}-end-error`} className='text-xs text-destructive'>
                           {endError}
                        </p>
                     )}
                     <p className='text-xs text-muted-foreground'>
                        {date < today() ? 'Hearth adds it on each due date from today on; earlier ones aren’t added.' : 'Hearth adds it on each due date, for the same people.'}
                     </p>
                  </fieldset>
               )}

               <fieldset className='space-y-2'>
                  <legend className='mb-1.5 text-sm font-medium'>Split</legend>
                  <RadioGroup value={mode} onValueChange={(v) => setMode(v as SplitMode)} className='grid grid-cols-3 gap-2'>
                     {MODES.map((m) => (
                        <label
                           key={m.mode}
                           className='flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-muted has-data-checked:border-primary has-data-checked:bg-primary/10'
                        >
                           <RadioGroupItem value={m.mode} />
                           {m.label}
                        </label>
                     ))}
                  </RadioGroup>
                  <p className='text-xs text-muted-foreground'>{MODES.find((m) => m.mode === mode)?.hint}</p>
                  <ul className='divide-y rounded-xl border' aria-describedby={splitError ? `${id}-split-error` : undefined}>
                     {rows.map((r) => (
                        <li key={r.memberId} className='flex min-h-12 items-center gap-3 px-3 py-2'>
                           <label className='flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm'>
                              <Checkbox checked={r.on} onCheckedChange={(on) => update(r.memberId, { on })} />
                              <span className='truncate'>{name(r.memberId)}</span>
                           </label>
                           {r.on && mode === 'shares' && (
                              <Input
                                 inputMode='numeric'
                                 value={r.weight}
                                 onChange={(e) => update(r.memberId, { weight: e.target.value })}
                                 className='w-16 text-right'
                                 aria-label={`Shares for ${name(r.memberId)}`}
                              />
                           )}
                           {r.on && mode === 'exact' && (
                              <Input
                                 inputMode='decimal'
                                 value={r.amount}
                                 onChange={(e) => update(r.memberId, { amount: e.target.value })}
                                 placeholder='0,00'
                                 className='w-24 text-right'
                                 aria-label={`Amount for ${name(r.memberId)} (€)`}
                              />
                           )}
                           {r.on && mode !== 'exact' && (
                              <span className='w-20 text-right text-sm text-muted-foreground tabular-nums'>{parts ? euro(parts.get(r.memberId) ?? 0) : '–'}</span>
                           )}
                        </li>
                     ))}
                  </ul>
                  {mode === 'exact' && amountOk && !splitError && (
                     <p className='text-xs text-muted-foreground' aria-live='polite'>
                        {exactSum === amountCents ? 'Adds up.' : `${euro(Math.abs(amountCents - exactSum))} ${exactSum < amountCents ? 'left to split' : 'too much'}.`}
                     </p>
                  )}
                  {splitError && (
                     <p id={`${id}-split-error`} className='text-xs text-destructive'>
                        {splitError}
                     </p>
                  )}
               </fieldset>
               {!repeats && <ReceiptField existingUrl={expense?.receiptUrl ?? null} value={receipt} onChange={setReceipt} />}
            </form>
            <DialogFooter>
               <Button type='button' variant='ghost' onClick={onClose}>
                  Cancel
               </Button>
               <Button type='submit' form={`${id}-form`} size='lg' className='px-4' disabled={busy}>
                  {busy ? 'Saving…' : editing ? 'Save' : repeats ? 'Add recurring expense' : 'Add expense'}
               </Button>
            </DialogFooter>
         </DialogContent>
      </Dialog>
   )
}
