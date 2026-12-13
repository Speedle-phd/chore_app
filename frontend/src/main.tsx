import { StrictMode, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import NotFound from './routes/NotFound.tsx'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from '@/components/theme-provider'
import AppLayout from './layout/AppLayout.tsx'
import ErrorPage from './routes/ErrorPage.tsx'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '@/lib/queryClient'
import { GuestOnly, RequireAuth } from '@/features/auth/AuthGuards'
import Login from './routes/auth/Login.tsx'
import { RequireHousehold } from '@/features/households/RequireHousehold'
import { Toaster } from '@/components/ui/sonner'
import { UpdatePrompt } from '@/components/UpdatePrompt'
import { MotionConfig } from 'motion/react'

/**
 * A page in its own chunk, fetched on first visit (the service worker precaches them all). The
 * router waits for it before navigating, so the current page stays until the next one is ready.
 * The shell, home, login and error pages stay in the main bundle for the first paint.
 */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({ Component: (await load()).default })

const router = createBrowserRouter([
   {
      // Signed-in app
      Component: RequireAuth,
      errorElement: <ErrorPage />,
      children: [
         { path: 'onboarding', lazy: page(() => import('./routes/Onboarding.tsx')) },
         {
            // The app itself needs a household
            Component: RequireHousehold,
            children: [
         {
            path: '/',
            Component: AppLayout,
            children: [
               { index: true, Component: App },
               { path: 'calendar', lazy: page(() => import('./routes/Calendar.tsx')) },
               { path: 'chores', lazy: page(() => import('./routes/Chores.tsx')) },
               { path: 'members', lazy: page(() => import('./routes/Members.tsx')) },
               { path: 'members/:memberId', lazy: page(() => import('./routes/MemberOverview.tsx')) },
               { path: 'shopping-list', lazy: page(() => import('./routes/ShoppingList.tsx')) },
               { path: 'recipes', lazy: page(() => import('./routes/Recipes.tsx')) },
               { path: 'recipes/new', lazy: page(() => import('./routes/RecipeEdit.tsx')) },
               { path: 'recipes/:recipeId', lazy: page(() => import('./routes/RecipeDetail.tsx')) },
               { path: 'recipes/:recipeId/edit', lazy: page(() => import('./routes/RecipeEdit.tsx')) },
               { path: 'packing', lazy: page(() => import('./routes/Packing.tsx')) },
               { path: 'packing/:listId', lazy: page(() => import('./routes/PackingListPage.tsx')) },
               { path: 'board', lazy: page(() => import('./routes/Board.tsx')) },
               { path: 'money', lazy: page(() => import('./routes/Money.tsx')) },
               { path: 'settings', lazy: page(() => import('./routes/Settings.tsx')) },
               { path: 'settings/guest', lazy: page(() => import('./routes/GuestEditor.tsx')) },
               { path: 'invitations', lazy: page(() => import('./routes/Invitations.tsx')) },
               { path: 'account', lazy: page(() => import('./routes/Account.tsx')) },
            ],
         },
            ],
         },
      ],
   },
   {
      // Only for signed-out visitors
      Component: GuestOnly,
      errorElement: <ErrorPage />,
      children: [
         { path: 'login', Component: Login },
         { path: 'signup', lazy: page(() => import('./routes/auth/Signup.tsx')) },
         { path: 'forgot-password', lazy: page(() => import('./routes/auth/ForgotPassword.tsx')) },
      ],
   },
   // Emailed links work whether or not someone is signed in on this device
   { path: 'verify-email', lazy: page(() => import('./routes/auth/VerifyEmail.tsx')), errorElement: <ErrorPage /> },
   { path: 'reset-password', lazy: page(() => import('./routes/auth/ResetPassword.tsx')), errorElement: <ErrorPage /> },
   { path: 'invite', lazy: page(() => import('./routes/Invite.tsx')), errorElement: <ErrorPage /> },
   // Public guest page behind a secret link (no sign-in, no app chrome)
   { path: 'guest/:token', lazy: page(() => import('./routes/GuestPage.tsx')), errorElement: <ErrorPage /> },
   { path: '*', Component: NotFound },
])

createRoot(document.getElementById('root')!).render(
   <StrictMode>
      <ThemeProvider
         defaultTheme='dark'
         storageKey='vite-ui-theme'
         
      >
         <QueryClientProvider client={queryClient}>
            <MotionConfig reducedMotion='user'>
               <RouterProvider router={router} />
               <Toaster richColors position='bottom-right' />
               <UpdatePrompt />
            </MotionConfig>
         </QueryClientProvider>
      </ThemeProvider>
   </StrictMode>,
)
