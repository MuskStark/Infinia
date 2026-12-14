/*
 * Provider stack for the header picker tests (card F2.12): the injected Api
 * over a recording fake fetch, one QueryClient, the dialog host and the
 * toast host. No router — the pickers mount directly. jsdom lacks two
 * DOM APIs the Radix menu machinery touches, so both are stubbed here the
 * same way ChatPage.test.tsx stubs ResizeObserver.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import { createApi, type Api } from '@infinia/v2-client'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { ReactNode } from 'react'

import { ApiProvider } from '../session/api.js'
import type { FetchHandler, RecordedRequest } from '../../test/chatHarness.js'
import { TEST_BASE_URL, jsonResponse } from '../../test/chatHarness.js'

export const NO_ROUTE_HANDLER: FetchHandler = () =>
  jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })

export interface HeaderHarness {
  view: RenderResult
  requests: RecordedRequest[]
}

export function renderWithHeaderProviders(ui: ReactNode, handler: FetchHandler = NO_ROUTE_HANDLER): HeaderHarness {
  const requests: RecordedRequest[] = []
  const fake: typeof fetch = async (input, init) => {
    const recorded: RecordedRequest = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      bodyText: typeof init?.body === 'string' ? init.body : null,
    }
    requests.push(recorded)
    return handler(recorded)
  }
  const api: Api = createApi({ fetch: fake, baseUrl: TEST_BASE_URL, token: 'test-token' })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={api}>
        <DialogHost>
          <ToastHost labels={{ close: '关闭' }}>{ui}</ToastHost>
        </DialogHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
  return { view, requests }
}

/** Installs the DOM stubs the Radix menu layer needs under jsdom. */
export function installMenuDomStubs(): void {
  if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
    HTMLElement.prototype.hasPointerCapture = (): boolean => false
  }
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
    HTMLElement.prototype.scrollIntoView = (): void => {}
  }
  if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
    HTMLElement.prototype.releasePointerCapture = (): void => {}
  }
}

/**
 * A JSON response whose body only arrives when `complete` runs — the PATCH
 * stays in flight so tests can observe the optimistic state before any
 * server answer.
 */
export function hangingJsonResponse(status: number): {
  response: Response
  complete(payload: unknown): void
} {
  let enqueue!: (chunk: Uint8Array) => void
  let close!: () => void
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      enqueue = (chunk) => controller.enqueue(chunk)
      close = () => controller.close()
    },
  })
  const response = new Response(stream, { status, headers: { 'Content-Type': 'application/json' } })
  return {
    response,
    complete: (payload: unknown) => {
      enqueue(new TextEncoder().encode(JSON.stringify(payload)))
      close()
    },
  }
}
