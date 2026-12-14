/*
 * Shared harness for the AppCard tests (card R6.7 §2): the fake Api, the
 * provider harness, a manual IntersectionObserver, and the dispatch/flush
 * helpers the state-machine assertions rely on.
 */
import { act, cleanup, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, vi } from 'vitest'
import type { McpResourceReadResult } from '@infinia/v2-protocol'
import type { Api, Platform } from '@infinia/v2-client'

import { McpAppsProvider } from './context.js'
import { resetOpenAppsForTests } from './registry.js'

// jsdom ships no IntersectionObserver; the card needs one to gate the open.
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  private readonly callback: IntersectionObserverCallback
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    FakeIntersectionObserver.instances.push(this)
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  trigger(isIntersecting: boolean): void {
    this.callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
}

export function installFakeIntersectionObserver(): void {
  FakeIntersectionObserver.instances = []
  window.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver
}

export function triggeredObserver(): FakeIntersectionObserver | undefined {
  return FakeIntersectionObserver.instances.at(-1)
}

const HTML = '<html><head><title>wizard</title></head><body><button type="button">go</button></body></html>'

export function readResult(meta: McpResourceReadResult['meta'] = {}): McpResourceReadResult {
  return { uri: 'ui://x/wizard', mimeType: 'text/html;profile=mcp-app', text: HTML, meta }
}

export interface FakeApiOptions {
  readResource?: () => Promise<McpResourceReadResult>
}

export function fakeApi(options: FakeApiOptions = {}): Api {
  return {
    mcp: {
      readResource: options.readResource ?? vi.fn(async () => readResult()),
      callToolFromApp: vi.fn(async () => ({ kind: 'result', result: { content: [], isError: false } })),
      resolveAppApproval: vi.fn(async () => ({ approvalId: 'app_1', decision: 'allow-once' })),
      listMcpTools: vi.fn(async () => ({
        items: [
          { name: 'estimate', description: 'estimate' },
          { name: 'split', description: 'split' },
        ],
        nextCursor: null,
      })),
      listMcpServers: vi.fn(async () => ({ items: [], nextCursor: null })),
    },
  } as unknown as Api
}

export const fakePlatform = { openExternal: vi.fn(async () => {}) } as unknown as Platform
export const setDraft = vi.fn()

export function newTestQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

/** Provider stack with the given api; `null` builds a fresh fake one. */
export function harnessWith(api: Api | null): (props: { children: ReactNode }) => ReactNode {
  const resolvedApi = api ?? fakeApi()
  const queryClient = newTestQueryClient()
  return function ApiHarness({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <McpAppsProvider
          value={{
            sessionId: 's_1',
            api: resolvedApi,
            platform: fakePlatform,
            draftKey: 's_1',
            setDraft,
            openExternal: fakePlatform.openExternal as (url: string) => Promise<void>,
          }}
        >
          {children}
        </McpAppsProvider>
      </QueryClientProvider>
    )
  }
}

export const tick = async (): Promise<void> => {
  await waitFor(() => expect(document.querySelector('[data-part="mcp-app-card"]')).toBeTruthy())
}

/** Dispatches a JSON-RPC frame as if the iframe had posted it, inside act. */
export async function postFromFrame(win: Window | null, data: unknown): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', { source: win, data }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

export function iframeOf(container: HTMLElement): HTMLIFrameElement {
  const iframe = container.querySelector<HTMLIFrameElement>('[data-part="mcp-app-frame"]')
  if (iframe === null) throw new Error('app iframe not mounted')
  return iframe
}

/** Flushes pending microtasks (resource read promise, connect) inside act. */
export async function actFlush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

export function cleanupAppCardTests(): void {
  cleanup()
  resetOpenAppsForTests()
  vi.restoreAllMocks()
}
