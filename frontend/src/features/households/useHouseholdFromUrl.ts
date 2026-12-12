import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useHousehold, useHouseholds, useSelectHousehold } from './householdsApi'

/**
 * Links from notifications name their household (`?household=<id>`): switch to it first (if
 * still a member), then drop the parameter. Used once, in the app shell, so every page's
 * links work for people in several households.
 */
export function useHouseholdFromUrl() {
   const household = useHousehold()
   const households = useHouseholds().data
   const selectHousehold = useSelectHousehold().mutate
   const [params, setParams] = useSearchParams()
   const wanted = params.get('household')
   useEffect(() => {
      if (!wanted || !households) return
      if (wanted !== household.id && households.some((h) => h.id === wanted)) selectHousehold(wanted)
      setParams(
         (p) => {
            p.delete('household')
            return p
         },
         { replace: true },
      )
   }, [wanted, households, household.id, selectHousehold, setParams])
}
