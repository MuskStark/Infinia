import { lazy, Suspense, type ReactNode } from 'react'

import { SiteFooter } from './components/SiteFooter.js'
import { SiteHeader } from './components/SiteHeader.js'
import DownloadPage from './pages/DownloadPage.js'
import { HomePage } from './pages/HomePage.js'
import { NotFoundPage } from './pages/NotFoundPage.js'
import { PrivacyPage, TermsPage } from './pages/LegalPages.js'
import { I18nProvider } from './i18n/index.js'
import { RouterProvider, useRoute } from './lib/router.js'
import { type SiteBootstrap, SiteProvider } from './lib/site.js'
import { ThemeProvider } from './lib/theme.js'

/*
 * Route table (specs/website R24, R29). The home, download, legal and 404
 * pages are part of the main bundle; the store, the account portal with the
 * authorization page, and the account center each load on first use.
 */
const StoreEntry = lazy(() => import('./pages/store/StorePages.js'))
const AuthEntry = lazy(() => import('./pages/auth/AuthEntry.js'))
const AccountEntry = lazy(() => import('./pages/account/AccountPage.js'))

function PageLoading() {
  return <div className="site-container pt-[72px]" />
}

function Page() {
  const { path } = useRoute()
  let page: ReactNode
  let fallback = <PageLoading />
  if (path === '/') page = <HomePage />
  else if (path === '/download') page = <DownloadPage />
  else if (path === '/legal/terms') page = <TermsPage />
  else if (path === '/legal/privacy') page = <PrivacyPage />
  else if (path.startsWith('/store')) {
    page = (
      <Suspense fallback={fallback}>
        <StoreEntry />
      </Suspense>
    )
  } else if (path.startsWith('/auth/') || path === '/authorize') {
    page = (
      <Suspense fallback={fallback}>
        <AuthEntry />
      </Suspense>
    )
  } else if (path === '/account') {
    page = (
      <Suspense fallback={fallback}>
        <AccountEntry />
      </Suspense>
    )
  } else page = <NotFoundPage />
  return <>{page}</>
}

/** True when `path` is one of the site's own document routes (used by tests and the 404 branch). */
export function isKnownPath(path: string): boolean {
  return (
    path === '/' ||
    path === '/download' ||
    path === '/legal/terms' ||
    path === '/legal/privacy' ||
    path === '/account' ||
    path === '/authorize' ||
    path.startsWith('/store') ||
    path.startsWith('/auth/')
  )
}

export function App({ bootstrap }: { bootstrap: SiteBootstrap }) {
  return (
    <I18nProvider>
      <ThemeProvider>
        <SiteProvider bootstrap={bootstrap}>
          <RouterProvider>
            <Site />
          </RouterProvider>
        </SiteProvider>
      </ThemeProvider>
    </I18nProvider>
  )
}

function Site() {
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--text)]">
      <SiteHeader />
      <main className="flex-1">
        <Page />
      </main>
      <SiteFooter />
    </div>
  )
}
