import { render } from '@testing-library/react'
import { vi } from 'vitest'
import type { ReactNode } from 'react'

import type { Account } from '@infinia/v2-protocol'
import { I18nProvider } from '../../i18n/index.js'
import { RouterProvider } from '../../lib/router.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap, SiteProvider } from '../../lib/site.js'
import { ThemeProvider } from '../../lib/theme.js'

/*
 * Test harness of the portal pages (specs/website 示例): the site's providers
 * at a fixed URL with Chinese as the language, and a JSON `fetch` stub whose
 * every call returns a fresh `Response` (a body can only be read once).
 */

/** The account the fixtures sign in as. */
export const ACCOUNT: Account = {
  id: 'acc_000000000001',
  email: 'me@example.com',
  displayName: 'Me',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: false,
  createdAt: '2026-12-12T08:00:00.000Z',
}

export interface MountOptions {
  /** The URL to start from, query included. */
  url: string
  /** The bootstrap account; the default is signed out. */
  account?: Account | null
}

/** Mounts `ui` inside the site's providers, at `url`, in Chinese. */
export function mountPage(ui: ReactNode, options: MountOptions) {
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', options.url)
  const bootstrap: SiteBootstrap = {
    config: DEFAULT_SITE_CONFIG,
    account: options.account === undefined ? null : options.account,
  }
  return render(
    <I18nProvider>
      <ThemeProvider>
        <SiteProvider bootstrap={bootstrap}>
          <RouterProvider>{ui}</RouterProvider>
        </SiteProvider>
      </ThemeProvider>
    </I18nProvider>,
  )
}

export interface JsonReply {
  status: number
  body: unknown
}

/** The answer for a URL a test did not expect. */
export const NOT_FOUND: JsonReply = { status: 404, body: { error: { code: 'ROUTE_NOT_FOUND', message: 'no such route' } } }

export type ReplyFor = (url: string, init: RequestInit) => JsonReply

/** Stubs `fetch` to answer JSON; every call builds its own `Response`. */
export function stubJsonFetch(replyFor: ReplyFor) {
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const { status, body } = replyFor(String(url), init ?? {})
    const responseInit: ResponseInit = { status }
    return status === 204 || status === 304 ? new Response(null, responseInit) : new Response(JSON.stringify(body), responseInit)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Stubs `fetch` with a call that never settles (the busy-button case). */
export function stubPendingFetch() {
  const fetchMock = vi.fn((_url: string | URL, _init?: RequestInit) => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
