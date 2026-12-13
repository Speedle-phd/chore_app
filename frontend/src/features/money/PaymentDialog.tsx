import { useId, useState } from 'react'
import { toast } from 'sonner'
import { apiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import FormAlert from '@/features/auth/FormAlert'
import { selectClass } from '@/features/calendar/styles'
import type { Member } from '@/features/households/householdsApi'
import { cn } from '@/lib/utils'
import { euroInput, MAX_AMOUNT_CENTS, parseEuro, today } from './format'
import { useSavePayment, type Payment, type Transfer } from './moneyApi'

/** Record money handed over to settle up: new (maybe from a suggestion) or edited. */
export function PaymentDialog({
   householdId,
   people,
   meId,
   payment,
   suggestion,
   onClose,
}: {
   householdId: string
   /** Who can be picked: accounts, plus people who left with a balance. */
   people: { id: string; member: Member | undefined }[]
   meId: string
   payment: Payment | null
   suggestion?: Transfer
   onClose: () => void
}) {
   const id = useId()
   const save = useSavePayment(householdId)
   const other = people.find((p) => p.id !== meId)?.id ?? meId
   const [fromId, setFromId] = useState(payment?.fromId ?? suggestion?.fromId ?? meId)
   const [toId, setToId] = useState(payment?.toId ?? suggestion?.toId ?? other)
   const initial = payment?.amountCents ?? suggestion?.cents
   const [amountText, setAmountText] = useState(initial ? euroInput(initial) : '')
   const [date, setDate] = useState(payment?.date ?? today())
   const [note, setNote] = useState(payment?.note ?? '')
   const [tried, setTried] = useState(false)

   const amountCents = parseEuro(amountText)
   const amountOk = amountCents !== null && amountCents >= 1 && amountCents <= MAX_AMOUNT_CENTS
   const amountError = tried && !amountOk ? 'Enter an amount, like 12,50.' : null
   const sameError = tried && fromId === toId ? 'Pick two different people.' : null
   const name = (memberId: string) => {
      const fname = people.find((p) => p.id === memberId)?.member?.fname ?? 'Former member'
      return memberId === meId ? `${fname} (me)` : fname
   }

   const submit = (e: React.FormEvent) => {
      e.preventDefault()
      setTried(true)
      if (!amountOk || fromId === toId) return
      save.mutate(
         { id: payment?.id ?? null, input: { fromId, toId, amountCents, date, note: note.trim() } },
         {
            onSuccess: () => {
               toast.success(payment ? 'Payment saved' : 'Payment recorded')
               onClose()
            },
         },
      )
   }

   const select = (value: string, onChange: (v: string) => void, labelId: string, describedBy?: string) => (
      <select id={labelId} value={value} onChange={(e) => onChange(e.target.value)} className={cn(selectClass, 'w-full')} aria-describedby={describedBy}>
         {people.map((p) => (
            <option key={p.id} value={p.id}>
               {name(p.id)}
            </option>
         ))}
      </select>
   )

   return (
      <Dialog open onOpenChange={(next) => !next && onClose()}>
         <DialogContent className='sm:max-w-md'>
            <DialogHeader>
               <DialogTitle>{payment ? 'Edit payment' : 'Record a payment'}</DialogTitle>
               <DialogDescription>Money handed over to settle up, e.g. cash or a bank transfer.</DialogDescription>
            </DialogHeader>
            <form id={`${id}-form`} onSubmit={submit} noValidate className='space-y-4'>
               {save.isError && <FormAlert tone='error' error={apiError(save.error)} />}
               <div className='grid gap-4 sm:grid-cols-2'>
                  <div className='space-y-1.5'>
                     <label htmlFor={`${id}-from`} className='text-sm font-medium'>
                        Who paid
                     </label>
                     {select(fromId, setFromId, `${id}-from`)}
                  </div>
                  <div className='space-y-1.5'>
                     <label htmlFor={`${id}-to`} className='text-sm font-medium'>
                        To whom
                     </label>
                     {select(toId, setToId, `${id}-to`, sameError ? `${id}-same-error` : undefined)}
                     {sameError && (
                        <p id={`${id}-same-error`} className='text-xs text-destructive'>
                           {sameError}
                        </p>
                     )}
                  </div>
               </div>
               <div className='grid gap-4 sm:grid-cols-2'>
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
                        autoFocus={!payment && !suggestion}
                     />
                     {amountError && (
                        <p id={`${id}-amount-error`} className='text-xs text-destructive'>
                           {amountError}
                        </p>
                     )}
                  </div>
                  <div className='space-y-1.5'>
                     <span className='text-sm font-medium' aria-hidden>
                        Date
                     </span>
                     <DatePicker value={date} onChange={(v) => v && setDate(v)} aria-label='Date' className='w-full' />
                  </div>
               </div>
               <div className='space-y-1.5'>
                  <label htmlFor={`${id}-note`} className='text-sm font-medium'>
                     Note <span className='font-normal text-muted-foreground'>(optional)</span>
                  </label>
                  <Input id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={100} placeholder='e.g. PayPal' />
               </div>
            </form>
            <DialogFooter>
               <Button type='button' variant='ghost' onClick={onClose}>
                  Cancel
               </Button>
               <Button type='submit' form={`${id}-form`} size='lg' className='px-4' disabled={save.isPending}>
                  {save.isPending ? 'Saving…' : payment ? 'Save payment' : 'Record payment'}
               </Button>
            </DialogFooter>
         </DialogContent>
      </Dialog>
   )
}
