import { useState } from 'react'
import { Plus } from 'lucide-react'
import PageHeader from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { useHousehold, useMembers } from '@/features/households/householdsApi'
import { MoneyView } from '@/features/money/MoneyView'
import { usePageMeta } from './usePageMeta'

/** Household money: who paid what, balances and settling up (plan docs/plans/household-money.md). */
const Money = () => {
   const meta = usePageMeta('/money')
   const household = useHousehold()
   const members = useMembers(household.id)
   const [adding, setAdding] = useState(false)

   return (
      <>
         <PageHeader
            title={meta?.label ?? 'Money'}
            description={meta?.subtitle}
            Icon={meta?.Icon}
            action={
               <Button onClick={() => setAdding(true)}>
                  <Plus />
                  Add expense
               </Button>
            }
         />
         <MoneyView key={household.id} household={household} members={members.data ?? []} adding={adding} onAdded={() => setAdding(false)} />
      </>
   )
}

export default Money
