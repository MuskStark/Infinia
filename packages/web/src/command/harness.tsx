// Test harness for the command palette (card F1.5): a memory-history router
// with the routes the palette can navigate to, the palette mounted at the
// root (as AppShell mounts it), a pathname probe for navigation assertions,
// and the provider stack (Api over a recording fake fetch + DialogHost).
// jsdom lacks two DOM APIs the upstream command/dialog layer touches, so
// both are stubbed here the same way ChatPage.test.tsx stubs them.
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useRouterState,
} from '@tanstack/react-router'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../chat/session/api.js'
import type { FetchHandler, RecordedRequest } from '../test/chatHarness.js'
import { createFakeApi, jsonResponse } from '../test/chatHarness.js'
import { CommandPalette, type CommandPaletteProps } from './CommandPalette.js'
import { resetCommandPaletteStoreForTests } from './paletteStore.js'

/** Installs the DOM stubs the cmdk/Radix layer needs under jsdom. */
export function installPaletteDomStubs(): void {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
  }
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
    HTMLElement.prototype.scrollIntoView = (): void => {}
  }
}

export function sessionFixture(id: string, title: string) {
  return {
    id,
    title,
    model: null,
    sandbox: 'workspace-write' as const,
    approvalPolicy: 'on-request' as const,
    pinned: false,
    archived: false,
    status: 'idle' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    // specs/projects R3 (card P1): the fixture session carries no project.
    projectId: null,
  }
}

export function sessionsHandler(titles: string[]): FetchHandler {
  return (request) => {
    if (request.method === 'GET' && request.url.pathname === '/api/v1/sessions') {
      return jsonResponse(200, {
        items: titles.map((title, index) => sessionFixture(`s_${index + 1}`, title)),
        nextCursor: null,
      })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

export interface PaletteHarness {
  view: RenderResult
  requests: RecordedRequest[]
  /** Current router pathname (the probe element's text). */
  location(): string
  /** Programmatic navigation, the way the palette itself navigates. */
  navigate(to: string): void
  unmount(): void
}

function LocationProbe() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return <div data-testid="location">{pathname}</div>
}

function RouteStub() {
  return null
}

const paletteRoutes = ['/', '/workflows', '/schedules', '/extensions', '/store'] as const

export interface PaletteHarnessOptions {
  handler?: FetchHandler
  paletteProps?: CommandPaletteProps
  /** Extra UI mounted next to the palette (e.g. the title band's search). */
  extra?: ReactNode
}

export function renderPalette(options: PaletteHarnessOptions = {}): PaletteHarness {
  installPaletteDomStubs()
  resetCommandPaletteStoreForTests()
  const fake = createFakeApi(options.handler ?? sessionsHandler([]))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  const rootRoute = createRootRoute({
    component: () => (
      <div>
        <LocationProbe />
        {options.extra}
        <CommandPalette {...options.paletteProps} />
      </div>
    ),
  })
  const routes = paletteRoutes.map((path) =>
    createRoute({ getParentRoute: () => rootRoute, path, component: RouteStub }),
  )
  const sessionRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/sessions/$id',
    component: RouteStub,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: RouteStub,
  })
  rootRoute.addChildren([...routes, sessionRoute, settingsRoute])

  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })

  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        {/* The palette items and the band mount paths that use hooks with
            toast seams need the host — the real shell mounts one above. */}
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <RouterProvider router={router} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )

  return {
    view,
    requests: fake.requests,
    location: () => {
      const probe = document.querySelector('[data-testid="location"]')
      if (probe === null) throw new Error('location probe missing')
      return probe.textContent ?? ''
    },
    navigate: (to: string) => {
      void router.navigate({ to })
    },
    unmount: () => {
      view.unmount()
      resetCommandPaletteStoreForTests()
    },
  }
}
