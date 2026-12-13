import { useId, useMemo, useState } from 'react'
import { BarChart3, RefreshCw } from 'lucide-react'
import { apiError } from '@/api/client'
import EmptyState from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { selectClass } from '@/features/calendar/styles'
import { StatTile } from '@/features/stats/parts'
import { niceTicks } from '@/features/stats/periods'
import { cn } from '@/lib/utils'
import { CATEGORY_LABELS, euro, monthLabel, monthsBefore, today, type MoneyCategory } from './format'
import { CategoryIcon } from './CategoryIcon'
import { useMoneyStats, type CategoryTotal, type MonthStats } from './moneyApi'

const PERIODS = [6, 12, 24] as const

/** Whole euros for axis ticks ("1.200 €"). */
const roundEuro = (euros: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(euros)
const shortMonth = (month: string) => new Date(`${month}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short' })

/**
 * "Your share" is part of the household total, so one hue at two strengths: solid for your share,
 * an opaque tint of it for everyone else's (lightness separates them, also with colour blindness).
 */
const MINE = 'bg-chart-1'
const OTHERS = 'bg-chart-1-soft'

/** Money → Statistics: spending per month and per category, the household's and your share (user decision 2026-12-13). */
export function MoneyStats({ householdId }: { householdId: string }) {
   const id = useId()
   const [months, setMonths] = useState<(typeof PERIODS)[number]>(12)
   const [categoryMonth, setCategoryMonth] = useState<string>('all')
   const thisMonth = today().slice(0, 7)
   const stats = useMoneyStats(householdId, { from: monthsBefore(thisMonth, months - 1), to: thisMonth })
   const series = useMemo(() => stats.data ?? [], [stats.data])
   const categories = useMemo(() => categoryTotals(series, categoryMonth), [series, categoryMonth])

   if (stats.isPending) {
      return <div className='h-72 animate-pulse rounded-2xl bg-muted' aria-busy='true' aria-label='Loading statistics' />
   }
   if (stats.isError) {
      return (
         <EmptyState Icon={BarChart3} title='Couldn’t load the statistics' description={apiError(stats.error).message}>
            <Button variant='outline' onClick={() => void stats.refetch()}>
               <RefreshCw />
               Try again
            </Button>
         </EmptyState>
      )
   }
   const total = series.reduce((sum, m) => sum + m.totalCents, 0)
   const mine = series.reduce((sum, m) => sum + m.mineCents, 0)

   return (
      <div className={cn('space-y-6 transition-opacity', stats.isPlaceholderData && 'opacity-60')} aria-busy={stats.isFetching}>
         <div className='flex flex-wrap items-center gap-2'>
            <label htmlFor={`${id}-period`} className='text-sm font-medium'>
               Period
            </label>
            <select
               id={`${id}-period`}
               value={months}
               onChange={(e) => {
                  setMonths(Number(e.target.value) as (typeof PERIODS)[number])
                  setCategoryMonth('all')
               }}
               className={selectClass}
            >
               {PERIODS.map((p) => (
                  <option key={p} value={p}>
                     Last {p} months
                  </option>
               ))}
            </select>
         </div>

         <div className='grid gap-3 sm:grid-cols-3'>
            <StatTile label='Household spent' value={euro(total)} />
            <StatTile label='Your share' value={euro(mine)} hint={total ? `${Math.round((mine / total) * 100)} % of it` : undefined} />
            <StatTile label='Household per month' value={euro(Math.round(total / months))} hint='on average' />
         </div>

         {total === 0 ? (
            <EmptyState Icon={BarChart3} title='No expenses in this period' description='Statistics appear once expenses are added.' />
         ) : (
            <>
               <section aria-labelledby={`${id}-months`} className='space-y-3 rounded-2xl border bg-card p-5'>
                  <h2 id={`${id}-months`} className='text-base font-semibold'>
                     Spending per month
                  </h2>
                  <Legend />
                  <MonthChart series={series} />
               </section>

               <section aria-labelledby={`${id}-categories`} className='space-y-4 rounded-2xl border bg-card p-5'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                     <h2 id={`${id}-categories`} className='text-base font-semibold'>
                        By category
                     </h2>
                     <select value={categoryMonth} onChange={(e) => setCategoryMonth(e.target.value)} className={selectClass} aria-label='Month for the categories'>
                        <option value='all'>All {months} months</option>
                        {[...series].reverse().map((m) => (
                           <option key={m.month} value={m.month}>
                              {monthLabel(m.month)}
                           </option>
                        ))}
                     </select>
                  </div>
                  <Legend />
                  <CategoryBars categories={categories} />
               </section>
            </>
         )}
      </div>
   )
}

/** Both views draw your share solid and the rest as a tint; text says the same, so colour is never the only cue. */
function Legend() {
   return (
      <ul className='flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground'>
         <li className='flex items-center gap-1.5'>
            <span aria-hidden className={cn('size-3 rounded-[3px]', MINE)} />
            Your share
         </li>
         <li className='flex items-center gap-1.5'>
            <span aria-hidden className={cn('size-3 rounded-[3px]', OTHERS)} />
            Everyone else’s
         </li>
      </ul>
   )
}

/** Totals per category for one month or the whole period, largest first. */
function categoryTotals(series: MonthStats[], month: string): CategoryTotal[] {
   const sums = new Map<MoneyCategory, CategoryTotal>()
   for (const m of series) {
      if (month !== 'all' && m.month !== month) continue
      for (const c of m.categories) {
         const sum = sums.get(c.category) ?? { category: c.category, totalCents: 0, mineCents: 0 }
         sum.totalCents += c.totalCents
         sum.mineCents += c.mineCents
         sums.set(c.category, sum)
      }
   }
   return [...sums.values()].sort((a, b) => b.totalCents - a.totalCents)
}

/**
 * One stacked column per month (your share at the base, everyone else's above, a 2 px gap
 * between). Like the chores chart: one focusable plot, arrow keys / Home / End and the pointer
 * pick a month, a status line reads it out, and a table carries every number.
 */
function MonthChart({ series }: { series: MonthStats[] }) {
   const [active, setActive] = useState<number | null>(null)
   const ticks = niceTicks(Math.max(...series.map((m) => m.totalCents), 0) / 100)
   const top = (ticks.at(-1) ?? 1) * 100
   const last = series.length - 1
   const point = active !== null ? series[active] : undefined
   // Labels: every month where they fit, every third one on a phone (in full, never cut).
   const every = Math.ceil(series.length / 12)
   const everyOnPhone = Math.ceil(series.length / 4)
   const describe = (m: MonthStats) => `${monthLabel(m.month)}: household ${euro(m.totalCents)}, your share ${euro(m.mineCents)}`
   const onKeyDown = (e: React.KeyboardEvent) => {
      const keys: Record<string, number> = { ArrowRight: Math.min((active ?? -1) + 1, last), ArrowLeft: Math.max((active ?? series.length) - 1, 0), Home: 0, End: last }
      const next = keys[e.key]
      if (next === undefined) return
      e.preventDefault()
      setActive(next)
   }

   return (
      <figure className='space-y-3'>
         <figcaption className='sr-only'>Household spending per month, with your share.</figcaption>
         <p role='status' className='sr-only'>
            {point ? describe(point) : ''}
         </p>
         {/* pt-6: headroom so the top tick label never touches the legend above. */}
         <div className='flex h-60 gap-2 pt-6'>
            <div className='relative w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums' aria-hidden>
               {ticks.map((t) => (
                  <span key={t} className='absolute right-0 -translate-y-1/2 whitespace-nowrap' style={{ bottom: `${((t * 100) / top) * 100}%` }}>
                     {roundEuro(t)}
                  </span>
               ))}
            </div>
            <div className='relative min-w-0 flex-1'>
               {ticks.map((t) => (
                  <div key={t} aria-hidden className='absolute inset-x-0 h-px bg-border' style={{ bottom: `${((t * 100) / top) * 100}%` }} />
               ))}
               <div
                  className='absolute inset-0 flex items-end rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card'
                  tabIndex={0}
                  role='group'
                  aria-label='Spending per month. Use the arrow keys to read each month.'
                  onKeyDown={onKeyDown}
                  onFocus={() => setActive((a) => a ?? last)}
                  onBlur={() => setActive(null)}
                  onPointerMove={(e) => {
                     const box = e.currentTarget.getBoundingClientRect()
                     setActive(Math.min(last, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * series.length))))
                  }}
                  onPointerLeave={() => setActive(null)}
               >
                  {series.map((m, i) => (
                     <span key={m.month} aria-hidden className='flex h-full min-w-0 flex-1 items-end justify-center'>
                        <span
                           className={cn('flex w-[min(28px,70%)] flex-col gap-[2px] transition-opacity', active !== null && active !== i && 'opacity-60')}
                           style={{ height: `${(m.totalCents / top) * 100}%` }}
                        >
                           {m.totalCents > m.mineCents && <span className={cn('block min-h-[2px] rounded-t-[4px]', OTHERS)} style={{ flexGrow: m.totalCents - m.mineCents }} />}
                           {m.mineCents > 0 && (
                              <span className={cn('block min-h-[2px]', MINE, m.totalCents === m.mineCents && 'rounded-t-[4px]')} style={{ flexGrow: m.mineCents }} />
                           )}
                        </span>
                     </span>
                  ))}
               </div>
               {point && active !== null && (
                  <div
                     aria-hidden
                     className='pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-lg border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md'
                     style={{ left: `${Math.min(85, Math.max(15, ((active + 0.5) / series.length) * 100))}%` }}
                  >
                     <span className='block text-sm font-semibold'>{euro(point.totalCents)}</span>
                     <span className='text-muted-foreground'>
                        {monthLabel(point.month)} · your share {euro(point.mineCents)}
                     </span>
                  </div>
               )}
            </div>
         </div>
         <div className='flex gap-2 ps-16 text-xs text-muted-foreground' aria-hidden>
            {series.map((m, i) => (
               <span key={m.month} className={cn('min-w-0 flex-1 text-center whitespace-nowrap', (i % everyOnPhone !== 0 || i % every !== 0) && 'max-sm:invisible')}>
                  {i % every === 0 || i % everyOnPhone === 0 ? shortMonth(m.month) : ''}
               </span>
            ))}
         </div>
         <details className='text-sm'>
            <summary className='cursor-pointer text-muted-foreground hover:text-foreground'>Show as table</summary>
            <table className='mt-2 w-full max-w-md text-left tabular-nums'>
               <thead className='text-muted-foreground'>
                  <tr>
                     <th className='py-1 font-medium'>Month</th>
                     <th className='py-1 text-right font-medium'>Household</th>
                     <th className='py-1 text-right font-medium'>Your share</th>
                  </tr>
               </thead>
               <tbody>
                  {series.map((m) => (
                     <tr key={m.month} className='border-t'>
                        <td className='py-1'>{monthLabel(m.month)}</td>
                        <td className='py-1 text-right'>{euro(m.totalCents)}</td>
                        <td className='py-1 text-right'>{euro(m.mineCents)}</td>
                     </tr>
                  ))}
               </tbody>
            </table>
         </details>
      </figure>
   )
}

/** One row per category: the amounts as text, and a bar (your share solid, the rest tinted) scaled to the largest. */
function CategoryBars({ categories }: { categories: CategoryTotal[] }) {
   if (categories.length === 0) return <p className='text-sm text-muted-foreground'>Nothing spent in this month.</p>
   const largest = categories[0]?.totalCents ?? 1
   return (
      <ul className='space-y-3'>
         {categories.map((c) => (
            <li key={c.category} className='space-y-1'>
               <p className='flex flex-wrap items-baseline justify-between gap-x-3 text-sm'>
                  <span className='flex items-center gap-2 font-medium'>
                     <CategoryIcon category={c.category} />
                     {CATEGORY_LABELS[c.category]}
                  </span>
                  <span className='tabular-nums'>
                     {euro(c.totalCents)} <span className='text-muted-foreground'>· yours {euro(c.mineCents)}</span>
                  </span>
               </p>
               <span aria-hidden className='flex h-3 gap-[2px]' style={{ width: `${Math.max(1, (c.totalCents / largest) * 100)}%` }}>
                  {c.mineCents > 0 && <span className={cn('block h-full rounded-s-[4px]', MINE, c.mineCents === c.totalCents && 'rounded-e-[4px]')} style={{ flexGrow: c.mineCents }} />}
                  {c.totalCents > c.mineCents && <span className={cn('block h-full rounded-e-[4px]', OTHERS, c.mineCents === 0 && 'rounded-s-[4px]')} style={{ flexGrow: c.totalCents - c.mineCents }} />}
               </span>
            </li>
         ))}
      </ul>
   )
}
