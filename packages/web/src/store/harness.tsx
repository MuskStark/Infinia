/*
 * Test harness for the store page suite (cards R10.22 / R10.23): schema-exact
 * fixtures for the store resources, a fake fetch answering the local store
 * routes from a mutable world, and a minimal memory-history router that
 * mounts the real StorePage under the provider stack (QueryClient →
 * ToastHost → DialogHost → PlatformProvider → ApiProvider). No network, no
 * dist, no desktop bridge.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type {
  CatalogPage,
  InstalledList,
  InstalledRecord,
  LocalInspection,
  StoreConfig,
  StoreEntry,
  UpdateCheck,
} from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import type { EventStreamConnect } from '../chat/session/stream.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { StorePage } from '../pages/StorePage.js'
import { createFakeApi, jsonResponse, type FetchHandler, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform, type FakePlatform } from '../test/fakePlatform.js'

const TS = '2026-12-01T08:00:00.000Z'
const SHA = 'a'.repeat(64)

export const TS_FIXTURE = TS

/** A schema-exact catalog entry with overridable fields (strictObject!). */
export function makeEntry(overrides: Partial<StoreEntry> & Pick<StoreEntry, 'id' | 'name'>): StoreEntry {
  return {
    summary: '一句话介绍',
    description: `# ${overrides.name}\n\n详细说明。`,
    category: 'productivity',
    iconEmoji: '📋',
    tags: ['demo'],
    homepage: null,
    repository: null,
    publisher: { name: 'Infinia 官方', verified: true },
    downloads: 6203,
    latest: {
      version: '1.4.2',
      publishedAt: TS,
      changelog: '首个版本。',
      sha256: SHA,
      size: 1024,
      permissions: [],
      servers: 0,
      skills: 0,
    },
    versions: [
      {
        version: '1.4.2',
        publishedAt: TS,
        changelog: '首个版本。',
        sha256: SHA,
        size: 1024,
        yanked: false,
      },
    ],
    ...overrides,
  }
}

export function makeInstalled(overrides: Partial<InstalledRecord> & Pick<InstalledRecord, 'packageId' | 'name'>): InstalledRecord {
  return {
    version: '1.0.0',
    source: 'store',
    installedAt: TS,
    sha256: SHA,
    servers: [],
    skills: [],
    ...overrides,
  }
}

export function makeUpdate(overrides: Partial<UpdateCheck> & Pick<UpdateCheck, 'packageId'>): UpdateCheck {
  return { name: overrides.packageId, installedVersion: '1.0.0', latestVersion: '1.1.0', ...overrides }
}

export function catalogPageOf(items: StoreEntry[]): CatalogPage {
  return { items, nextCursor: null, fetchedAt: TS, stale: false }
}

export function installedListOf(items: InstalledRecord[]): InstalledList {
  return { items, nextCursor: null }
}

export function makeInspection(overrides: Partial<LocalInspection['entry']> & Pick<LocalInspection['entry'], 'id' | 'name'>): LocalInspection {
  return {
    entry: {
      description: '本地包',
      version: '0.9.0',
      permissions: [],
      servers: 0,
      skills: 1,
      ...overrides,
    },
    sha256: SHA,
    size: 2048,
    path: '/tmp/x/a.ipk',
  }
}

export const DEFAULT_CONFIG: StoreConfig = { url: '', storeKey: '', allowPrivate: false }

/** The store routes' default answers from a world the test can mutate. */
export function storeHandler(
  world: {
    catalog: StoreEntry[]
    installed: InstalledRecord[]
    updates: UpdateCheck[]
    config?: StoreConfig
  },
  extra?: (request: RecordedRequest) => Response | undefined,
): FetchHandler {
  return (request) => {
    const answered = extra?.(request)
    if (answered !== undefined) return answered
    const { method } = request
    const { pathname } = request.url
    if (method === 'GET' && pathname === '/api/v1/store/catalog') return jsonResponse(200, catalogPageOf(world.catalog))
    if (method === 'GET' && pathname === '/api/v1/store/installed') return jsonResponse(200, installedListOf(world.installed))
    if (method === 'POST' && pathname === '/api/v1/store/check') return jsonResponse(200, { items: world.updates })
    if (method === 'GET' && pathname === '/api/v1/store/config') return jsonResponse(200, world.config ?? DEFAULT_CONFIG)
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
}

export interface StoreHarness {
  view: RenderResult
  requests: RecordedRequest[]
  platform: FakePlatform
  unmount(): void
}

export interface RenderStorePageOptions {
  handler?: FetchHandler
  connect?: EventStreamConnect | undefined
  platform?: FakePlatform
  /** The app's own query client (its real retry defaults); tests otherwise get retries switched off. */
  queryClient?: QueryClient | undefined
}

export async function renderStorePage(options: RenderStorePageOptions = {}): Promise<StoreHarness> {
  await initI18n()
  const fake = createFakeApi(options.handler ?? storeHandler({ catalog: [], installed: [], updates: [] }))
  const platform = options.platform ?? createFakePlatform()
  const queryClient =
    options.queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const storeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/store',
    component: (): ReactNode => <StorePage connect={options.connect} />,
  })
  const extensionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/extensions',
    component: (): ReactNode => <div data-part="extensions-stub" />,
  })
  rootRoute.addChildren([storeRoute, extensionsRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/store'] }),
  })

  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={platform}>
            <ApiProvider api={fake.api}>
              <RouterProvider router={router} />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return {
    view,
    requests: fake.requests,
    platform,
    unmount: () => view.unmount(),
  }
}

/**
 * Renders a bare component (StoreDetail / StoreConfigDialog) under the same
 * provider stack — no router, the page already covers the route wiring.
 */
export async function renderStoreComponent(ui: ReactNode, handler: FetchHandler): Promise<{ requests: RecordedRequest[]; platform: FakePlatform }> {
  await initI18n()
  const fake = createFakeApi(handler)
  const platform = createFakePlatform()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={platform}>
            <ApiProvider api={fake.api}>{ui}</ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: fake.requests, platform }
}
