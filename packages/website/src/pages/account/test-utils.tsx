import { type ReactNode } from 'react'
import { render } from '@testing-library/react'
import { vi } from 'vitest'

import type { Account, Device, PublisherPackage } from '@infinia/v2-protocol'

import { I18nProvider } from '../../i18n/index.js'
import { RouterProvider } from '../../lib/router.js'
import { DEFAULT_SITE_CONFIG, SiteProvider, type SiteBootstrap } from '../../lib/site.js'
import { ThemeProvider } from '../../lib/theme.js'

/*
 * Test helpers of the account center: the provider stack every card needs,
 * a fetch stub that answers per URL, and the fixtures of specs/account and
 * specs/store. Each mocked call builds a fresh `Response` — a body can be
 * read only once.
 */

/** A signed-in visitor (E15: `isPublisher:false`, `emailVerified:true`). */
export const ACCOUNT: Account = {
  id: 'acc_000000000001',
  email: 'me@example.com',
  displayName: 'Me',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: false,
  createdAt: '2026-01-02T00:00:00.000Z',
}

/** The same visitor after enabling publishing. */
export const PUBLISHER_ACCOUNT: Account = { ...ACCOUNT, isPublisher: true }

export const DEVICE: Device = {
  id: 'ses_000000000001',
  name: 'Infinia · macOS',
  current: true,
  createdAt: '2026-01-02T00:00:00.000Z',
  lastSeenAt: '2026-12-01T00:00:00.000Z',
}

const SHA = 'ab'.repeat(32)

/** A draft package with one version (E16). */
export const DEMO_PACKAGE: PublisherPackage = {
  id: 'app.infinia.demo',
  name: 'Demo',
  summary: 'A demo.',
  description: '',
  category: 'developer-tools',
  iconEmoji: null,
  tags: [],
  homepage: null,
  repository: null,
  status: 'draft',
  downloads: 0,
  versions: [{ version: '1.0.0', changelog: null, sha256: SHA, size: 3, permissions: [], yanked: false, createdAt: '2026-12-01T00:00:00.000Z' }],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

/** Renders `ui` inside the site's provider stack, signed in as `bootstrap.account`. */
export function withSite(ui: ReactNode, options: { url?: string; bootstrap?: SiteBootstrap } = {}) {
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', options.url ?? '/account')
  const bootstrap: SiteBootstrap = options.bootstrap ?? { config: DEFAULT_SITE_CONFIG, account: ACCOUNT }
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

/** JSON answer with a fresh body. */
export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

/** The error envelope of specs/account §接口. */
export function errorResponse(code: string, status: number): Response {
  return jsonResponse({ error: { code, message: 'developer message' } }, status)
}

/**
 * Replaces the global `fetch` with a function routed by `answer`. The mock
 * records every call as `[url, init]` for assertions on method and headers.
 */
export function stubFetch(answer: (url: string, init: RequestInit | undefined) => Response): ReturnType<typeof vi.fn> {
  const mock = vi.fn((input: string | URL | Request, init?: RequestInit): Response => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    return answer(url, init)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}
