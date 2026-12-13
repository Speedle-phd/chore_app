import { Outlet } from 'react-router'
import type { NavigationItem } from '@/types/types'
import Header from './Header'
import MainWrapper from './MainWrapper'
import { useHousehold } from '@/features/households/householdsApi'
import { useHouseholdRoom } from '@/features/realtime/useHouseholdRoom'
import { useHouseholdFromUrl } from '@/features/households/useHouseholdFromUrl'
import { useSyncTimezone } from '@/features/account/useSyncTimezone'
import { useMe } from '@/features/auth/authApi'
import { useKeepThisDeviceSubscribed } from '@/features/push/pushApi'
import {
   Calendar,
   ChefHat,
   ClipboardCheck,
   Home,
   Luggage,
   MessagesSquare,
   Settings,
   ShoppingCartPlus,
   UserGroup,
   Wallet,
} from 'lucide-react'

const navigationItems: NavigationItem[] = [
   {
      label: 'Hearth',
      href: '/',
      Icon: Home,
      subtitle: 'Your household at a glance',
      place: 'logo',
   },
   {
      label: 'Calendar',
      href: '/calendar',
      Icon: Calendar,
      subtitle: 'Plan the week together',
      place: 'main',
   },
   {
      label: 'Chores',
      href: '/chores',
      Icon: ClipboardCheck,
      subtitle: 'Who does what, and when',
      place: 'main',
   },
   {
      label: 'Members',
      href: '/members',
      Icon: UserGroup,
      subtitle: 'The schnuffis who make this place schnuffelicious',
      place: 'household',
   },
   {
      label: 'Shopping',
      href: '/shopping-list',
      Icon: ShoppingCartPlus,
      subtitle: 'Never forget the milk again',
      place: 'main',
   },
   {
      label: 'Recipes',
      href: '/recipes',
      Icon: ChefHat,
      subtitle: 'What’s cooking, and what it needs',
      place: 'main',
   },
   {
      label: 'Packing',
      href: '/packing',
      Icon: Luggage,
      subtitle: 'Ready for the next trip',
      place: 'main',
   },
   {
      label: 'Board',
      href: '/board',
      Icon: MessagesSquare,
      subtitle: 'Notes, quick polls and the household chat',
      place: 'main',
   },
   {
      label: 'Money',
      href: '/money',
      Icon: Wallet,
      subtitle: 'Who paid what, and who’s even',
      // In the household menu: a 7th header link hid the household name at 1024 px (measured 2026-12-13).
      place: 'household',
   },
   {
      label: 'Settings',
      href: '/settings',
      Icon: Settings,
      subtitle: 'Make Hearth feel like home',
      place: 'household',
   },
]
export type { NavigationItem }

const AppLayout = () => {
   // Live updates for the household on screen.
   useHouseholdRoom(useHousehold().id)
   useSyncTimezone()
   useHouseholdFromUrl()
   useKeepThisDeviceSubscribed(useMe().data?.id)
   return (
      <div className='flex min-h-dvh flex-col'>
         <Header navigationItems={navigationItems} />
         <MainWrapper>
            <Outlet context={{ navigationItems }} />
         </MainWrapper>
      </div>
   )
}

export default AppLayout
