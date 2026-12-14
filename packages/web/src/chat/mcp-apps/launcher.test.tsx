// Card R6.7 §2 acceptance (specs/mcp R35, E30; R25): the in-memory launcher
// store per session, the composer「工具」entries derived from the servers'
// bound tools (Excel 拆分 for the built-in excel server), the「＋」menu group,
// and launcher cards mounting AppCards immediately (no viewport wait).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpResourceReadResult } from '@infinia/v2-protocol'
import type { Api, Platform } from '@infinia/v2-client'

// The bridge factory is wrapped with a creation counter: a parent re-render
// must not rebuild the bridge of a mounted launcher (regression).
const bridgeStats = { created: 0 }
vi.mock('./bridge.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bridge.js')>()
  return {
    ...actual,
    createAppBridge: (deps: Parameters<typeof actual.createAppBridge>[0]) => {
      bridgeStats.created += 1
      return actual.createAppBridge(deps)
    },
  }
})

import { initI18n } from '../../i18n/index.js'
import { Composer } from '../composer/Composer.js'
import { McpAppsProvider, type McpAppsContextValue } from './context.js'
import { LauncherCards, useMcpAppEntries, useMcpAppEntriesOf } from './launcher.js'
import { resetMcpAppLaunchersForSession, useMcpAppLauncherStore } from './launcher.js'
import type { McpAppMenuEntry } from './menu.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  resetMcpAppLaunchersForSession(null)
  vi.restoreAllMocks()
})

let queryClient: QueryClient

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

describe('launcher store (R35)', () => {
  it('add/remove and resetFor drop the previous session’s launchers', () => {
    resetMcpAppLaunchersForSession('s_1')
    const store = useMcpAppLauncherStore.getState()
    store.add({ serverId: 'excel', resourceUri: 'ui://excel/splitter' })
    store.add({ serverId: 'excel', resourceUri: 'ui://excel/splitter' })
    expect(useMcpAppLauncherStore.getState().launchers).toHaveLength(2)
    const first = useMcpAppLauncherStore.getState().launchers[0]
    useMcpAppLauncherStore.getState().remove(first?.id ?? '')
    expect(useMcpAppLauncherStore.getState().launchers).toHaveLength(1)
    // A different session id drops every launcher of the previous one.
    resetMcpAppLaunchersForSession('s_2')
    expect(useMcpAppLauncherStore.getState().launchers).toHaveLength(0)
    // Resetting the same session again keeps whatever is open.
    useMcpAppLauncherStore.getState().add({ serverId: 'excel', resourceUri: 'ui://excel/splitter' })
    resetMcpAppLaunchersForSession('s_2')
    expect(useMcpAppLauncherStore.getState().launchers).toHaveLength(1)
  })
})

function fakeApiWithBoundTools(): Api {
  return {
    mcp: {
      listMcpServers: vi.fn(async () => ({
        items: [
          { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
          { id: 'm1', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'connected' },
          { id: 'm2', name: 'off', transport: 'stdio', command: 'npx', enabled: false, status: 'disconnected' },
        ],
        nextCursor: null,
      })),
      listMcpTools: vi.fn(async (_id: string) => ({
        items:
          _id === 'excel'
            ? [
                { name: 'analyze', description: 'analyze', ui: { resourceUri: 'ui://excel/splitter' } },
                { name: 'browse', description: 'browse', ui: { resourceUri: 'ui://excel/splitter' } },
                { name: 'plain', description: 'no ui' },
              ]
            : [],
        nextCursor: null,
      })),
    },
  } as unknown as Api
}

function EntriesProbe({ onEntries }: { onEntries: (entries: readonly McpAppMenuEntry[]) => void }): ReactNode {
  const entries = useMcpAppEntries()
  return <div data-part="probe" data-count={entries.length}>{entries.map((entry) => entry.label).join(',')}</div>
}

describe('useMcpAppEntries (R35/E30)', () => {
  it('one entry per (serverId, resourceUri) of ui-bound tools; excel gets its localized label', async () => {
    const api = fakeApiWithBoundTools()
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <McpAppsProvider
          value={{
            sessionId: 's_1',
            api,
            platform: { openExternal: async () => {} } as unknown as Platform,
            draftKey: 's_1',
            setDraft: () => {},
            openExternal: async () => {},
          }}
        >
          <EntriesProbe onEntries={() => {}} />
        </McpAppsProvider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(container.querySelector('[data-part="probe"]')?.textContent).toBe('Excel 拆分'))
    expect(api.mcp.listMcpTools).toHaveBeenCalledWith('excel')
    expect(api.mcp.listMcpTools).not.toHaveBeenCalledWith('m2')
  })
})

/** Renders the context-free hook's whole state so tests read it off the DOM. */
function EntriesOfProbe({ api }: { api: Api | null }): ReactNode {
  const { entries, loading, unlisted } = useMcpAppEntriesOf(api)
  return (
    <div
      data-part="probe-of"
      data-loading={loading ? 'true' : 'false'}
      data-count={entries.length}
      data-unlisted={unlisted.join(',')}
    >
      {entries.map((entry) => (
        <span
          key={`${entry.serverId}:${entry.resourceUri}`}
          data-server-name={entry.serverName ?? ''}
          data-transport={entry.transport ?? ''}
          data-tool-count={entry.toolCount === undefined ? '' : String(entry.toolCount)}
        >
          {entry.label}
        </span>
      ))}
    </div>
  )
}

type ServerList = Awaited<ReturnType<Api['mcp']['listMcpServers']>>

/** A gate that holds one servers listing in flight until the test releases it. */
function deferredServerList(): { promise: Promise<ServerList>; resolve: (value: ServerList) => void } {
  let resolve!: (value: ServerList) => void
  const promise = new Promise<ServerList>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('useMcpAppEntriesOf (R124)', () => {
  it('settled: the same entries as the provider hook, loading false', async () => {
    const api = fakeApiWithBoundTools()
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={api} />
      </QueryClientProvider>,
    )
    const probe = await waitFor(() => {
      const node = container.querySelector('[data-part="probe-of"]')
      expect(node?.textContent).toBe('Excel 拆分')
      return node
    })
    expect(probe?.getAttribute('data-loading')).toBe('false')
  })

  it('entries carry serverName, transport and the server\'s total toolCount (R124 ③)', async () => {
    // excel lists three tools (analyze, browse, plain) — the count is the
    // server's total, not the bound-app count.
    const api = fakeApiWithBoundTools()
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={api} />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(container.querySelector('[data-part="probe-of"]')?.textContent).toBe('Excel 拆分'))
    const first = container.querySelector('[data-part="probe-of"] > span')
    expect(first?.getAttribute('data-server-name')).toBe('excel')
    expect(first?.getAttribute('data-transport')).toBe('builtin')
    expect(first?.getAttribute('data-tool-count')).toBe('3')
  })

  it('api null: no entries and loading false — nothing to wait for', () => {
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={null} />
      </QueryClientProvider>,
    )
    const probe = container.querySelector('[data-part="probe-of"]')
    expect(probe?.textContent).toBe('')
    expect(probe?.getAttribute('data-count')).toBe('0')
    expect(probe?.getAttribute('data-loading')).toBe('false')
  })

  it('in flight: loading true while the servers listing is gated, false once settled', async () => {
    const gate = deferredServerList()
    const api = {
      mcp: {
        listMcpServers: vi.fn(() => gate.promise),
        listMcpTools: vi.fn(async (_id: string) => ({
          items:
            _id === 'excel'
              ? [{ name: 'analyze', description: 'analyze', ui: { resourceUri: 'ui://excel/splitter' } }]
              : [],
          nextCursor: null,
        })),
      },
    } as unknown as Api
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={api} />
      </QueryClientProvider>,
    )
    const probe = () => container.querySelector('[data-part="probe-of"]')
    await waitFor(() => expect(probe()?.getAttribute('data-loading')).toBe('true'))
    gate.resolve({
      items: [
        { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
      ],
      nextCursor: null,
    } as ServerList)
    await waitFor(() => expect(probe()?.getAttribute('data-loading')).toBe('false'))
    expect(probe()?.textContent).toBe('Excel 拆分')
  })

  // R124 ③〔2026-12-12 修订 · 卡 R9.7〕: the list is never held back by one
  // server — measured on the real host, a server that could not connect kept
  // the tools page on「正在加载…」for ~20s (1.6s per failing listing × 4
  // attempts, 2/4/8s of retry backoff) while the built-in App had answered in 3ms.
  it('one server\'s listing never settles — the Apps of the others still show and loading is false', async () => {
    const api = {
      mcp: {
        listMcpServers: vi.fn(async () => ({
          items: [
            { id: 'm1', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'connected' },
            { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
          ],
          nextCursor: null,
        })),
        // files hangs; excel answers at once.
        listMcpTools: vi.fn(
          async (id: string) =>
            id === 'excel'
              ? { items: [{ name: 'analyze', description: 'analyze', ui: { resourceUri: 'ui://excel/splitter' } }], nextCursor: null }
              : new Promise<never>(() => {}),
        ),
      },
    } as unknown as Api
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={api} />
      </QueryClientProvider>,
    )
    const probe = () => container.querySelector('[data-part="probe-of"]')
    await waitFor(() => expect(probe()?.textContent).toBe('Excel 拆分'))
    expect(probe()?.getAttribute('data-loading')).toBe('false')
    expect(probe()?.getAttribute('data-unlisted')).toBe('')
  })

  it('a failed listing costs its server its rows and is reported by name', async () => {
    const api = {
      mcp: {
        listMcpServers: vi.fn(async () => ({
          items: [
            { id: 'm1', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'failed' },
            { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
          ],
          nextCursor: null,
        })),
        listMcpTools: vi.fn(async (id: string) => {
          if (id === 'm1') throw new Error('UPSTREAM_MCP_FAILED')
          return { items: [{ name: 'analyze', description: 'analyze', ui: { resourceUri: 'ui://excel/splitter' } }], nextCursor: null }
        }),
      },
    } as unknown as Api
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={api} />
      </QueryClientProvider>,
    )
    const probe = () => container.querySelector('[data-part="probe-of"]')
    await waitFor(() => expect(probe()?.getAttribute('data-unlisted')).toBe('files'))
    expect(probe()?.textContent).toBe('Excel 拆分')
    expect(probe()?.getAttribute('data-loading')).toBe('false')
  })

  // The harness turns retries off by default; the tools listing opts into
  // exactly one retry half a second later, so a failing server settles in two
  // attempts instead of the query library's default four.
  it('a failed listing is retried once, half a second later, and no more', async () => {
    const listing = vi.fn(async () => {
      throw new Error('UPSTREAM_MCP_FAILED')
    })
    const api = {
      mcp: {
        listMcpServers: vi.fn(async () => ({
          items: [{ id: 'm1', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'failed' }],
          nextCursor: null,
        })),
        listMcpTools: listing,
      },
    } as unknown as Api
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <EntriesOfProbe api={api} />
      </QueryClientProvider>,
    )
    const probe = () => container.querySelector('[data-part="probe-of"]')
    await waitFor(() => expect(probe()?.getAttribute('data-unlisted')).toBe('files'), { timeout: 4000 })
    expect(listing).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(probe()?.getAttribute('data-loading')).toBe('false'))
    // Past the would-be second retry's delay the count stays at two.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1200)
    })
    expect(listing).toHaveBeenCalledTimes(2)
  })
})

describe('Composer「工具」menu group (R35/E30)', () => {
  it('lists the excel entry; selecting it reports the (serverId, resourceUri) pair', () => {
    const onOpenApp = vi.fn()
    render(
      <Composer
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
        status="idle"
        toolbar={{
          onTrigger: () => {},
          apps: [{ serverId: 'excel', resourceUri: 'ui://excel/splitter', label: 'Excel 拆分' }],
          onOpenApp,
        }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    const menu = screen.getByRole('menu')
    expect(menu.textContent).toContain('工具')
    const item = screen.getByRole('menuitem', { name: 'Excel 拆分' })
    fireEvent.click(item)
    expect(onOpenApp).toHaveBeenCalledWith({ serverId: 'excel', resourceUri: 'ui://excel/splitter' })
  })

  it('renders no 工具 group when the entry list is empty', () => {
    render(
      <Composer
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
        status="idle"
        toolbar={{ onTrigger: () => {}, apps: [], onOpenApp: vi.fn() }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(screen.getByRole('menu').textContent).not.toContain('工具')
  })
})

describe('LauncherCards (R35/E30)', () => {
  it('mounts an AppCard immediately for each launcher of the current session', async () => {
    const api = {
      mcp: {
        readResource: vi.fn(async (): Promise<McpResourceReadResult> => ({
          uri: 'ui://excel/splitter',
          mimeType: 'text/html;profile=mcp-app',
          text: '<html><head></head><body>form</body></html>',
          meta: {},
        })),
      },
    } as unknown as Api
    resetMcpAppLaunchersForSession('s_1')
    useMcpAppLauncherStore.getState().add({ serverId: 'excel', resourceUri: 'ui://excel/splitter' })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <McpAppsProvider
          value={{
            sessionId: 's_1',
            api,
            platform: { openExternal: async () => {} } as unknown as Platform,
            draftKey: 's_1',
            setDraft: () => {},
            openExternal: async () => {},
          }}
        >
          <LauncherCards />
        </McpAppsProvider>
      </QueryClientProvider>,
    )
    // No viewport wait: the iframe mounts straight away.
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-frame"]')).not.toBeNull())
  })

  it('keeps the bridge of a mounted launcher across parent re-renders', async () => {
    // The context value is memoised by the page (as in ChatPage); only the
    // launcher itself re-renders here.
    // Regression: the launcher passed a fresh `onClosed` on every render, so
    // each re-render of the message list disposed the live bridge and built
    // one that never connects to the already-mounted iframe — every later
    // App call then went unanswered.
    const api = {
      mcp: {
        readResource: vi.fn(async (): Promise<McpResourceReadResult> => ({
          uri: 'ui://excel/splitter',
          mimeType: 'text/html;profile=mcp-app',
          text: '<html><head></head><body>form</body></html>',
          meta: {},
        })),
      },
    } as unknown as Api
    resetMcpAppLaunchersForSession('s_1')
    useMcpAppLauncherStore.getState().add({ serverId: 'excel', resourceUri: 'ui://excel/splitter' })
    const value: McpAppsContextValue = {
      sessionId: 's_1',
      api,
      platform: { openExternal: async () => {} } as unknown as Platform,
      draftKey: 's_1',
      setDraft: () => {},
      openExternal: async () => {},
    }
    const providers = (tick: number): ReactNode => (
      <QueryClientProvider client={queryClient}>
        <McpAppsProvider value={value}>
          <div data-tick={tick}>
            <LauncherCards />
          </div>
        </McpAppsProvider>
      </QueryClientProvider>
    )
    const view = render(providers(0))
    await waitFor(() => expect(view.container.querySelector('[data-part="mcp-app-frame"]')).not.toBeNull())
    const created = bridgeStats.created
    expect(created).toBeGreaterThan(0)
    view.rerender(providers(1))
    view.rerender(providers(2))
    expect(view.container.querySelector('[data-tick="2"]')).not.toBeNull()
    expect(bridgeStats.created).toBe(created)
  })

  it('renders nothing without the provider (embedded lists show no Apps)', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <LauncherCards />
      </QueryClientProvider>,
    )
    expect(document.querySelector('[data-part="mcp-app-launchers"]')).toBeNull()
  })
})
