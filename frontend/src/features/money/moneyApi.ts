import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { MoneyCategory, SplitMode, SplitPerson } from './format'

/** Server: backend/src/money/moneyViews.ts, moneyService.ts */
export type Expense = {
   id: string
   createdBy: string
   payerId: string
   title: string
   amountCents: number
   category: MoneyCategory
   /** `YYYY-MM-DD` */
   date: string
   split: { mode: SplitMode; people: SplitPerson[] }
   shares: { memberId: string; cents: number }[]
   createdAt: string
   editedAt: string | null
}
export type Payment = {
   id: string
   createdBy: string
   fromId: string
   toId: string
   amountCents: number
   date: string
   note: string
   createdAt: string
   editedAt: string | null
}
export type Transfer = { fromId: string; toId: string; cents: number }
export type MoneyOverview = {
   /** Accounts that can be picked; other ids belong to people who left. */
   people: string[]
   /** Positive: gets money back. Only people who aren't settled. */
   balances: { memberId: string; cents: number }[]
   settleUp: Transfer[]
   expenses: Expense[]
   payments: Payment[]
   canChangeAll: boolean
}
export type ExpenseInput = {
   title: string
   amountCents: number
   category: MoneyCategory
   date: string
   payerId: string
   split: { mode: SplitMode; people: SplitPerson[] }
}
export type PaymentInput = { fromId: string; toId: string; amountCents: number; date: string; note: string }

const base = (hid: string) => `/households/${hid}/money`
/** Prefix of every money query of the household (the live 'money' notice refreshes it). */
export const moneyKey = (hid: string) => ['household', hid, 'money'] as const

/** Entries of the months `from`–`to` (`YYYY-MM`), balances over everything. */
export function useMoney(hid: string, range: { from: string; to: string }) {
   return useQuery({
      queryKey: [...moneyKey(hid), range.from, range.to],
      queryFn: async () => (await api.get<MoneyOverview>(base(hid), { params: range })).data,
      // Loading earlier months keeps the list on screen.
      placeholderData: keepPreviousData,
   })
}

/** Balances change with every entry: refetch the overview after any write. */
function useRefresh(hid: string) {
   const queryClient = useQueryClient()
   return () => queryClient.invalidateQueries({ queryKey: moneyKey(hid) })
}

export function useSaveExpense(hid: string) {
   const refresh = useRefresh(hid)
   return useMutation({
      mutationFn: async ({ id, input }: { id: string | null; input: ExpenseInput }) =>
         (id ? await api.put<Expense>(`${base(hid)}/expenses/${id}`, input) : await api.post<Expense>(`${base(hid)}/expenses`, input)).data,
      onSuccess: refresh,
   })
}

export function useDeleteExpense(hid: string) {
   const refresh = useRefresh(hid)
   return useMutation({
      mutationFn: async (id: string) => {
         await api.delete(`${base(hid)}/expenses/${id}`)
      },
      onSuccess: refresh,
   })
}

export function useSavePayment(hid: string) {
   const refresh = useRefresh(hid)
   return useMutation({
      mutationFn: async ({ id, input }: { id: string | null; input: PaymentInput }) =>
         (id ? await api.put<Payment>(`${base(hid)}/payments/${id}`, input) : await api.post<Payment>(`${base(hid)}/payments`, input)).data,
      onSuccess: refresh,
   })
}

export function useDeletePayment(hid: string) {
   const refresh = useRefresh(hid)
   return useMutation({
      mutationFn: async (id: string) => {
         await api.delete(`${base(hid)}/payments/${id}`)
      },
      onSuccess: refresh,
   })
}
