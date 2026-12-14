import type { ReactNode } from 'react'
import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import type { StoreEntry, StoreEntryVersion } from '@infinia/v2-protocol'

import { I18nProvider } from '../../i18n/index.js'
import { RouterProvider } from '../../lib/router.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap, SiteProvider } from '../../lib/site.js'
import { ThemeProvider } from '../../lib/theme.js'

/*
 * Shared fixtures and mount helper for the store page tests (S-25 E12–E14).
 * The language is pinned to Chinese because jsdom's browser language is
 * en-US, and the examples quote the Chinese copy.
 */

/** A full entry the directory and the detail page can render. */
export function makeEntry(overrides: Partial<StoreEntry> = {}): StoreEntry {
  const versions: StoreEntryVersion[] = [
    {
      version: '1.2.0',
      publishedAt: '2026-12-01T00:00:00.000Z',
      changelog: 'Adds a table of contents.',
      sha256: 'a'.repeat(64),
      size: 1_500_000,
      yanked: false,
    },
  ]
  const entry: StoreEntry = {
    id: 'app.infinia.doc-tools',
    name: 'Doc Tools',
    summary: 'Reads and validates documentation.',
    description: '# Doc Tools\n\nReads **docs**.',
    category: 'developer-tools',
    iconEmoji: '📘',
    tags: ['docs'],
    homepage: 'https://doc-tools.example',
    repository: 'https://github.com/example/doc-tools',
    publisher: { name: '发布者名', verified: true },
    downloads: 12,
    latest: {
      version: '1.2.0',
      publishedAt: '2026-12-01T00:00:00.000Z',
      changelog: 'Adds a table of contents.',
      sha256: 'a'.repeat(64),
      size: 1_500_000,
      permissions: ['exec'],
      servers: 0,
      skills: 1,
    },
    versions,
  }
  return { ...entry, ...overrides }
}

/** Installs the fetch stub of this test file: one fresh Response per call. */
export function stubFetch(respond: () => { status: number; body: unknown }): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => {
    const { status, body } = respond()
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Mounts `ui` at `url` with the site's providers and the `language` (Chinese unless given). */
export function mountAt(ui: ReactNode, url: string, language: 'zh' | 'en' = 'zh'): void {
  localStorage.setItem('infinia.site.lang', language)
  window.history.replaceState(null, '', url)
  const bootstrap: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }
  render(
    <I18nProvider>
      <ThemeProvider>
        <SiteProvider bootstrap={bootstrap}>
          <RouterProvider>{ui}</RouterProvider>
        </SiteProvider>
      </ThemeProvider>
    </I18nProvider>,
  )
}

/** Drains the promise chain of a resolved fetch so the UI settles. */
export async function flush(): Promise<void> {
  await act(async () => {})
}
