import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, RefreshCw, Wallet } from 'lucide-react'
import { apiError } from '@/api/client'
import EmptyState from '@/components/EmptyState'
import PageHeader from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useHousehold, useMembers } from '@/features/households/householdsApi'
import { MoneyStats } from '@/features/money/MoneyStats'
import { MoneyView } from '@/features/money/MoneyView'
import { usePageMeta } from './usePageMeta'

/** Household money: who paid what, balances and settling up, and statistics (plan docs/plans/household-money.md). Tab in the URL (?tab=stats). */
const Money = () => {
   const meta = usePageMeta('/money')
   const household = useHousehold()
   const members = useMembers(household.id)
   const [adding, setAdding] = useState(false)
   const [params, setParams] = useSearchParams()
   const tab = params.get('tab') === 'stats' ? 'stats' : 'overview'

   return (
      <>
         <PageHeader
            title={meta?.label ?? 'Money'}
            description={meta?.subtitle}
            Icon={meta?.Icon}
            action={
               <Button
                  onClick={() => {
                     // The dialog lives in the overview (the statistics tab has no people pickers).
                     if (tab !== 'overview') setParams({}, { replace: true })
                     setAdding(true)
                  }}
               >
                  <Plus />
                  Add expense
               </Button>
            }
         />
         <Tabs value={tab} onValueChange={(v) => setParams(v === 'overview' ? {} : { tab: String(v) }, { replace: true })}>
            <TabsList className='mb-5'>
               <TabsTrigger value='overview'>Overview</TabsTrigger>
               <TabsTrigger value='stats'>Statistics</TabsTrigger>
            </TabsList>
            <TabsContent value='overview'>
               {members.isPending ? (
                  <p role='status' className='py-10 text-center text-sm text-muted-foreground'>
                     Loading money…
                  </p>
               ) : members.isError ? (
                  <EmptyState Icon={Wallet} title='Couldn’t load the household' description={apiError(members.error).message}>
                     <Button variant='outline' onClick={() => void members.refetch()}>
                        <RefreshCw />
                        Try again
                     </Button>
                  </EmptyState>
               ) : (
                  <MoneyView key={household.id} household={household} members={members.data} adding={adding} onAdded={() => setAdding(false)} />
               )}
            </TabsContent>
            <TabsContent value='stats'>
               <MoneyStats key={household.id} householdId={household.id} />
            </TabsContent>
         </Tabs>
      </>
   )
}

export default Money
