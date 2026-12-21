// Test harness for the chat page (card F2.1): a recording fake fetch
// answering from a caller-supplied handler, a fake event-stream pump whose
// events are pushed by the test, and a provider stack + memory-history
// router that mounts the real route under test. No real network anywhere.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { render, type RenderResult } from '@testing-library/react'
import { Profiler, type ProfilerOnRenderCallback, type ReactNode } from 'react'
import { createApi, type Api, type Event } from '@infinia/v2-client'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { useTranslation } from 'react-i18next'

import { createTestRouter } from '../app/router.js'
import { ApiProvider } from '../chat/session/api.js'
import {
  SessionStreamProvider,
  type EventStreamConnect,
  type SessionStreamSeam,
} from '../chat/session/stream.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'

export const TEST_BASE_URL = 'http://127.0.0.1:8787'

export interface RecordedRequest {
  url: URL
  method: string
  bodyText: string | null
}

export interface FakeApi {
  api: Api
  requests: RecordedRequest[]
}

/**
 * Answers one recorded request. A returned `Promise<Response>` is awaited by
 * the fake fetch (the fake is async), which lets tests hold a probe in
 * flight — e.g. the MCP connection test's running state (F4.5).
 */
export type FetchHandler = (request: RecordedRequest) => Response | Promise<Response>

/** A fetch that records every request and answers from `handler`. */
export function createFakeApi(handler: FetchHandler): FakeApi {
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
  return { api: createApi({ fetch: fake, baseUrl: TEST_BASE_URL, token: 'test-token' }), requests }
}

export function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Empty 204 answer for DELETE/void routes. */
export function noContentResponse(): Response {
  return new Response(null, { status: 204 })
}

export interface EventPump {
  connect: EventStreamConnect
  /** Feeds one event to the provider's consumption loop. */
  emit(event: Event): void
  /** Resolves once the provider has finished consuming (unmount/abort). */
  done(): Promise<void>
}

/** A fake stream source: the provider consumes whatever the test emits. */
export function createEventPump(): EventPump {
  const queue: Event[] = []
  let wake: (() => void) | null = null
  let finished: (() => void) | null = null
  let running = false
  const connect: EventStreamConnect = ({ signal }) =>
    (async function* () {
      running = true
      try {
        for (;;) {
          while (queue.length > 0) {
            const event = queue.shift()
            if (event === undefined) break
            yield event
          }
          if (signal.aborted) return
          await new Promise<void>((resolve) => {
            wake = resolve
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          wake = null
        }
      } finally {
        running = false
        finished?.()
      }
    })()
  return {
    connect,
    emit: (event) => {
      queue.push(event)
      wake?.()
    },
    done: () =>
      new Promise<void>((resolve) => {
        if (!running) {
          resolve()
          return
        }
        finished = resolve
      }),
  }
}

export interface ChatHarness {
  view: RenderResult
  requests: RecordedRequest[]
  /** Pushes an event into the fake stream the page is consuming. */
  emit(event: Event): void
  unmount(): Promise<void>
}

/**
 * A connect that answers per-session history replays with an immediate
 * boundary (an empty log — exactly what the server does for a fresh
 * session) and rides the harness pump for live frames. For tests that boot
 * the empty session at `/`: the greeting waits for the replay boundary
 * (R146), so without a replay answer it would never appear.
 */
export function replayPumpConnect(pump: EventPump): EventStreamConnect {
  return (options) => {
    if (options.sessionId !== undefined && options.stopAfterReplay === true) {
      return (async function* () {
        options.onReplayEnd?.()
      })()
    }
    return pump.connect(options)
  }
}

export interface ChatHarnessOptions {
  /** Fetch handler for the injected Api (default: every route 404s). */
  handler?: FetchHandler
  /** Overrides the stream transport (default: the harness pump). */
  connect?: EventStreamConnect | undefined
  /**
   * Replaces the seam's fetch and runs the REAL transport
   * (`sseEventStream`) over it — for the connection-budget tests
   * (specs/web R42) that must count HTTP requests, not fake-pump yields.
   * Without it the seam forbids fetch so tests stay on the fake pump.
   */
  seamFetch?: typeof fetch | undefined
  /**
   * Render profiler hook (idle re-render measurements): every commit under
   * the route calls it, exactly like `React.Profiler`'s `onRender`.
   */
  onRender?: ProfilerOnRenderCallback | undefined
}

const EMPTY_WORLD: FetchHandler = () =>
  jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })

/** ToastHost + DialogHost wrapper; labels come from the i18n layer. */
function HostsWithToast({ children }: { children: ReactNode }): ReactNode {
  const { t } = useTranslation()
  return (
    <PlatformProvider platform={undefined}>
      <ToastHost labels={{ close: t('app.common.close') }}>
        <DialogHost>{children}</DialogHost>
      </ToastHost>
    </PlatformProvider>
  )
}

/**
 * Renders a route of the real router under the chat provider stack:
 * QueryClient + ApiProvider + SessionStreamProvider (fake pump) + the
 * platform seam and the dialog/toast hosts (the page wires into all of them).
 */
export function renderChatRoute(path: string, options: ChatHarnessOptions = {}): ChatHarness {
  const fake = createFakeApi(options.handler ?? EMPTY_WORLD)
  const pump = createEventPump()
  const seam: SessionStreamSeam = {
    baseUrl: TEST_BASE_URL,
    token: 'test-token',
    fetch:
      options.seamFetch ??
      ((input, init) => {
        void input
        void init
        throw new Error('chatHarness: the fake pump replaces the SSE transport; no fetch expected')
      }),
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const router = createTestRouter([path])

  const onRender: ProfilerOnRenderCallback = options.onRender ?? (() => {})

  // A seam fetch means the REAL transport (sseEventStream) is under test; the
  // fake pump would only hide the HTTP requests it must count. The default
  // pump carries live frames ONLY: a replay connection shares no queue with
  // it, else an emitted frame may be taken by the page's replay loop, which
  // folds on its next slice, and a test that emits then reads at once races.
  const connect =
    options.connect ??
    (options.seamFetch !== undefined ? undefined : replayPumpConnect(pump))

  const tree = (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <SessionStreamProvider seam={seam} connect={connect}>
          <HostsWithToast>
            <Profiler id="chat-route" onRender={onRender}>
              <RouterProvider router={router} />
            </Profiler>
          </HostsWithToast>
        </SessionStreamProvider>
      </ApiProvider>
    </QueryClientProvider>
  )

  const view = render(tree)
  return {
    view,
    requests: fake.requests,
    emit: (event) => pump.emit(event),
    unmount: async () => {
      view.unmount()
      await pump.done()
    },
  }
}
