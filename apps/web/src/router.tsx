import {
  createRootRoute,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Link,
  lazyRouteComponent,
  Outlet,
  useMatches,
  useRouterState,
} from '@tanstack/react-router'
import { type ReactNode, Suspense, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { AccountSyncProvider } from './components/account-sync.tsx'
import { AnnouncerProvider } from './components/announcer.tsx'
import { LocaleSync } from './components/locale-sync.tsx'
import { SiteFooter } from './components/site-footer.tsx'
import { SiteHeader } from './components/site-header.tsx'
import { Button } from './components/ui/button.tsx'
import { LoadingText } from './components/ui/spinner.tsx'
import { namespacesFor } from './i18n/resources.ts'
import { useDocumentTitle } from './lib/use-document-title.ts'
import { validateAdminSearch } from './routes/admin-tabs.ts'
import { BoardPage, validateBoardSearch } from './routes/board-page.tsx'
import { LandingPage } from './routes/landing-page.tsx'
import { validatePrintSearch } from './routes/print-options.ts'
import { validateStartSearch } from './routes/start-methods.ts'
import { StartPage } from './routes/start-page.tsx'
import { useGuestState } from './store/guest-store.ts'

// The board and the start page are where almost every visit begins, so they ship in the main bundle. Every other
// page is loaded when it is first opened (or when a link to it is hovered).
const authPages = () => import('./routes/auth-pages.tsx')
const SignInPage = lazyRouteComponent(authPages, 'SignInPage')
const SignUpPage = lazyRouteComponent(authPages, 'SignUpPage')
const ForgotPasswordPage = lazyRouteComponent(authPages, 'ForgotPasswordPage')
const ResetPasswordPage = lazyRouteComponent(authPages, 'ResetPasswordPage')
const AccountPage = lazyRouteComponent(authPages, 'AccountPage')
const UnsubscribePage = lazyRouteComponent(authPages, 'UnsubscribePage')
const ImpressumPage = lazyRouteComponent(() => import('./legal/impressum-page.tsx'), 'ImpressumPage')
const DatenschutzPage = lazyRouteComponent(() => import('./legal/datenschutz-page.tsx'), 'DatenschutzPage')
const AdminPage = lazyRouteComponent(() => import('./routes/admin-page.tsx'), 'AdminPage')
const CalendarPage = lazyRouteComponent(() => import('./routes/calendar-page.tsx'), 'CalendarPage')
const ContactPage = lazyRouteComponent(() => import('./routes/contact-page.tsx'), 'ContactPage')
const PrintPage = lazyRouteComponent(() => import('./routes/print-page.tsx'), 'PrintPage')
const SharedPlanPage = lazyRouteComponent(() => import('./routes/shared-plan-page.tsx'), 'SharedPlanPage')
const UpdateProgrammePage = lazyRouteComponent(
  () => import('./routes/update-programme-page.tsx'),
  'UpdateProgrammePage',
)

/** Keys of `common:pageTitles`; a route without one keeps the title it sets itself (the print page). */
type PageTitleKey =
  | 'plan'
  | 'start'
  | 'update'
  | 'signIn'
  | 'signUp'
  | 'forgot'
  | 'reset'
  | 'account'
  | 'legalNotice'
  | 'privacy'
  | 'shared'
  | 'unsubscribe'
  | 'admin'
  | 'contact'
  | 'calendar'
  | 'about'

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    title?: PageTitleKey
  }
}

function PageTitle({ page }: { page: PageTitleKey }) {
  const { t } = useTranslation('common')
  useDocumentTitle(t(`pageTitles.${page}`))
  return null
}

function RouteTitle() {
  const page = useMatches({ select: (matches) => matches.at(-1)?.staticData.title })
  return page ? <PageTitle page={page} /> : null
}

/** Holds a page back until its messages are there; the first page's are loaded before the app renders. */
function PageMessages({ children }: { children: ReactNode }) {
  const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? '/' })
  const { plan } = useGuestState()
  const needed = namespacesFor(pathname, plan !== null)
  const { i18n } = useTranslation(needed)
  // i18next counts a failed download as loaded and would show the message keys; the error page offers a reload.
  if (needed.some((namespace) => !i18n.hasResourceBundle(i18n.language, namespace))) {
    throw new Error('Loading chunk failed: messages')
  }
  return children
}

/**
 * After a page change, moves focus to the new heading; the link that was used is often gone. Sits next to the page, so
 * it waits with it for its messages.
 */
function PageFocus() {
  const pathname = useRouterState({ select: (state) => state.resolvedLocation?.pathname })
  const previous = useRef(pathname)
  useEffect(() => {
    const from = previous.current
    previous.current = pathname
    if (from === undefined || from === pathname) return
    // A page or dialog that placed the focus itself keeps it.
    if (document.activeElement?.closest('main, [role="dialog"], [role="alertdialog"]')) return
    const target = document.querySelector<HTMLElement>('h1') ?? document.querySelector('main')
    if (!target) return
    target.tabIndex = -1
    target.focus()
  }, [pathname])
  return null
}

/** Moves focus past the header; pages each render their own main element. */
function SkipLink() {
  const { t } = useTranslation('common')
  return (
    // biome-ignore lint/a11y/useValidAnchor: a real skip link; the click handler also moves focus, which a hash alone doesn't do for a tabindex=-1 main
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:ring-2 focus:ring-indigo-600 dark:focus:bg-zinc-900"
      onClick={(event) => {
        const main = document.querySelector('main')
        if (!main) return
        event.preventDefault()
        main.id = 'main'
        main.tabIndex = -1
        main.focus()
      }}
    >
      {t('skipToContent')}
    </a>
  )
}

const isStaleChunk = (error: unknown) =>
  /dynamically imported module|importing a module script|loading chunk|loading css chunk/i.test(
    error instanceof Error ? error.message : '',
  )

function RouteError({ error }: ErrorComponentProps) {
  const { i18n } = useTranslation('common')
  // The messages of the chosen language may be what failed to load.
  const lng = [i18n.language, 'de', 'en'].find((language) => i18n.hasResourceBundle(language, 'common'))
  const t = i18n.getFixedT(lng ?? i18n.language, 'common')
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center">
      <div role="alert" className="space-y-4">
        <h1 className="text-xl font-semibold">{t('routeError.title')}</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t(isStaleChunk(error) ? 'routeError.stale' : 'routeError.body')}
        </p>
        <Button variant="primary" onClick={() => window.location.reload()}>
          {t('routeError.reload')}
        </Button>
      </div>
    </main>
  )
}

function RouteNotFound() {
  const { t } = useTranslation('common')
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">{t('notFound.title')}</h1>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('notFound.body')}</p>
      <Link
        to="/"
        className="inline-block text-sm font-medium text-indigo-700 underline dark:text-indigo-300"
      >
        {t('notFound.home')}
      </Link>
    </main>
  )
}

function RoutePending() {
  const { t } = useTranslation('common')
  return (
    <main>
      <LoadingText className="justify-center py-16">{t('loading')}</LoadingText>
    </main>
  )
}

const rootRoute = createRootRoute({
  component: () => (
    <AnnouncerProvider>
      <AccountSyncProvider>
        <SkipLink />
        <RouteTitle />
        {/* At least one screen tall, with the page growing, so the footer sits at the bottom of short pages. */}
        <div className="flex min-h-dvh flex-col">
          <SiteHeader />
          <div className="flex-1">
            <Suspense fallback={<RoutePending />}>
              <PageMessages>
                <Outlet />
                <PageFocus />
              </PageMessages>
            </Suspense>
          </div>
          <SiteFooter />
        </div>
        <LocaleSync />
      </AccountSyncProvider>
    </AnnouncerProvider>
  ),
})

const boardRoute = createRoute({
  staticData: { title: 'plan' },
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: validateBoardSearch,
  component: BoardPage,
})
const startRoute = createRoute({
  staticData: { title: 'start' },
  getParentRoute: () => rootRoute,
  path: '/start',
  validateSearch: validateStartSearch,
  component: StartPage,
})
const aboutRoute = createRoute({
  staticData: { title: 'about' },
  getParentRoute: () => rootRoute,
  path: '/about',
  component: LandingPage,
})
const printRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/print',
  validateSearch: validatePrintSearch,
  component: PrintPage,
})
const updateProgrammeRoute = createRoute({
  staticData: { title: 'update' },
  getParentRoute: () => rootRoute,
  path: '/plan/update',
  component: UpdateProgrammePage,
})
const signInRoute = createRoute({
  staticData: { title: 'signIn' },
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  component: SignInPage,
})
const signUpRoute = createRoute({
  staticData: { title: 'signUp' },
  getParentRoute: () => rootRoute,
  path: '/sign-up',
  component: SignUpPage,
})
const forgotRoute = createRoute({
  staticData: { title: 'forgot' },
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  component: ForgotPasswordPage,
})
const resetRoute = createRoute({
  staticData: { title: 'reset' },
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage,
})
const accountRoute = createRoute({
  staticData: { title: 'account' },
  getParentRoute: () => rootRoute,
  path: '/account',
  component: AccountPage,
})
const impressumRoute = createRoute({
  staticData: { title: 'legalNotice' },
  getParentRoute: () => rootRoute,
  path: '/legal-notice',
  component: ImpressumPage,
})
const datenschutzRoute = createRoute({
  staticData: { title: 'privacy' },
  getParentRoute: () => rootRoute,
  path: '/privacy',
  component: DatenschutzPage,
})
const calendarRoute = createRoute({
  staticData: { title: 'calendar' },
  getParentRoute: () => rootRoute,
  path: '/calendar',
  component: CalendarPage,
})
const contactRoute = createRoute({
  staticData: { title: 'contact' },
  getParentRoute: () => rootRoute,
  path: '/contact',
  component: ContactPage,
})
const sharedRoute = createRoute({
  staticData: { title: 'shared' },
  getParentRoute: () => rootRoute,
  path: '/shared/$token',
  component: SharedPlanPage,
})

const unsubscribeRoute = createRoute({
  staticData: { title: 'unsubscribe' },
  getParentRoute: () => rootRoute,
  path: '/unsubscribe',
  component: UnsubscribePage,
})

const adminRoute = createRoute({
  staticData: { title: 'admin' },
  getParentRoute: () => rootRoute,
  path: '/admin',
  validateSearch: validateAdminSearch,
  component: AdminPage,
})

export const routeTree = rootRoute.addChildren([
  boardRoute,
  startRoute,
  updateProgrammeRoute,
  signInRoute,
  signUpRoute,
  forgotRoute,
  resetRoute,
  accountRoute,
  impressumRoute,
  datenschutzRoute,
  sharedRoute,
  unsubscribeRoute,
  adminRoute,
  contactRoute,
  calendarRoute,
  aboutRoute,
  printRoute,
])

type RouterOptions = Parameters<typeof createRouter<typeof routeTree>>[0]

export const createAppRouter = (history?: RouterOptions['history']) =>
  createRouter({
    routeTree,
    history,
    defaultNotFoundComponent: RouteNotFound,
    defaultErrorComponent: RouteError,
    defaultPendingComponent: RoutePending,
  })

export type AppRouter = ReturnType<typeof createAppRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter
  }
}
