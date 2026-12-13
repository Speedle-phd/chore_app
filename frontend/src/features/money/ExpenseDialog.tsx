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
import { CATEGORY_LABELS, euro, euroInput, MAX_AMOUNT_CENTS, MAX_WEIGHT, MONEY_CATEGORIES, parseEuro, previewSplit, today, type MoneyCategory, type SplitMode } from './format'
import { useSaveExpense, type Expense, type ExpenseInput } from './moneyApi'

const MODES: { mode: SplitMode; label: string; hint: string }[] = [
   { mode: 'equal', label: 'Equally', hint: 'Everyone ticked pays the same.' },
   { mode: 'shares', label: 'By shares', hint: 'E.g. 2 and 1: the first pays twice as much.' },
   { mode: 'exact', label: 'Exact amounts', hint: 'Enter each part; they must add up to the total.' },
]

/** Prefilled values for a new expense, e.g. from clearing the shopping basket. */
export type ExpenseDraft = Partial<Pick<ExpenseInput, 'title' | 'category'>>

type Row = { memberId: string; on: boolean; weight: string; amount: string }

/** Add or edit an expense: amount, what for, who paid, and how it's split. */
export function ExpenseDialog({
   householdId,
   people,
   meId,
   expense,
   draft,
   onClose,
}: {
   householdId: string
   /** Who can be picked, in display order; may include people who left (on an old entry). */
   people: { id: string; member: Member | undefined }[]
   meId: string
   expense: Expense | null
   draft?: ExpenseDraft
   onClose: () => void
}) {
   const id = useId()
   const save = useSaveExpense(householdId)
   const [title, setTitle] = useState(expense?.title ?? draft?.title ?? '')
   const [amountText, setAmountText] = useState(expense ? euroInput(expense.amountCents) : '')
   const [category, setCategory] = useState<MoneyCategory>(expense?.category ?? draft?.category ?? 'groceries')
   const [date, setDate] = useState(expense?.date ?? today())
   const [payerId, setPayerId] = useState(expense?.payerId ?? meId)
   const [mode, setMode] = useState<SplitMode>(expense?.split.mode ?? 'equal')
   const [rows, setRows] = useState<Row[]>(() =>
      people.map((p) => {
         const saved = expense?.split.people.find((s) => s.memberId === p.id)
         return {
            memberId: p.id,
            on: expense ? Boolean(saved) : true,
            weight: String(saved?.weight ?? 1),
            amount: saved?.cents !== undefined ? euroInput(saved.cents) : '',
         }
      }),
   )
   const [tried, setTried] = useState(false)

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
      save.mutate(
         { id: expense?.id ?? null, input: { title: title.trim(), amountCents, category, date, payerId, split: { mode, people: splitPeople } } },
         {
            onSuccess: () => {
               toast.success(expense ? 'Expense saved' : 'Expense added')
               onClose()
            },
         },
      )
   }

   return (
      <Dialog open onOpenChange={(next) => !next && onClose()}>
         <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
            <DialogHeader>
               <DialogTitle>{expense ? 'Edit expense' : 'New expense'}</DialogTitle>
               <DialogDescription>Who paid, and who it was for.</DialogDescription>
            </DialogHeader>
            <form id={`${id}-form`} onSubmit={submit} noValidate className='space-y-4'>
               {save.isError && <FormAlert tone='error' error={apiError(save.error)} />}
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
                        autoFocus={!expense}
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
                        Date
                     </span>
                     <DatePicker value={date} onChange={(v) => v && setDate(v)} aria-label='Date' className='w-full' />
                  </div>
               </div>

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
            </form>
            <DialogFooter>
               <Button type='button' variant='ghost' onClick={onClose}>
                  Cancel
               </Button>
               <Button type='submit' form={`${id}-form`} size='lg' className='px-4' disabled={save.isPending}>
                  {save.isPending ? 'Saving…' : expense ? 'Save expense' : 'Add expense'}
               </Button>
            </DialogFooter>
         </DialogContent>
      </Dialog>
   )
}
