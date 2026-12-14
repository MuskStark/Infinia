// Composition of the F0.7 skeleton + F1.4 wiring: Platform seam,
// server-data queries, the dialog/toast hosts, and the router under one
// shell. i18n is initialised in main.tsx before render.
//
// `api` is injected by the desktop shell; when absent, the browser build
// creates one from the host bootstrap (app/host.ts): the real host injects
// `window.__INFINIA__` with the server origin and the Bearer token, and a
// page without the injection falls back to its own origin with no token —
// loopback dev only. The F2.1 event stream rides the same seam:
// `events.seam` defaults to the bootstrapped origin/token over window.fetch,
// and `events` overrides the transport wholesale for tests or hosts with
// different credentials.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api, Platform } from '@infinia/v2-client'
import { createApi } from '@infinia/v2-client'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../chat/session/api.js'
import {
  SessionStreamProvider,
  type EventStreamConnect,
  type SessionStreamSeam,
} from '../chat/session/stream.js'
import { DesktopIntegration } from '../desktop/DesktopIntegration.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { StartupGate, type StartupGateProps } from '../startup/StartupGate.js'
import { readHostBootstrap, type ResolvedHostBootstrap } from './host.js'
import { createAppRouter } from './router.js'

const queryClient = new QueryClient()

export interface AppProps {
  /** Injected by the desktop shell; undefined uses the browser platform. */
  platform: Platform | undefined
  /** Injected API client; undefined creates a browser client from the host bootstrap. */
  api?: Api | undefined
  /** Event stream seam/transport overrides; undefined uses the browser seam. */
  events?: SessionEventsOptions | undefined
  /** F6.1 gate seams (host reader, retry tuning) minus children; undefined uses the defaults. */
  startup?: Omit<StartupGateProps, 'children'> | undefined
  /**
   * Pre-resolved bootstrap (F7.1): main.tsx awaits `resolveHostBootstrap()`
   * — the desktop bridge channel when present, `window.__INFINIA__` otherwise
   * — and passes the result so the browser client/seam skip a second read.
   */
  bootstrap?: ResolvedHostBootstrap | undefined
}

export interface SessionEventsOptions {
  /** Replaces the default browser seam (bootstrap, no token, window.fetch). */
  seam?: SessionStreamSeam | undefined
  /** Replaces the default SSE retry transport (tests inject a fake). */
  connect?: EventStreamConnect | undefined
}

function browserApi(bootstrap?: ResolvedHostBootstrap | undefined): Api {
  const host = bootstrap ?? readHostBootstrap()
  return createApi({ fetch: (input, init) => window.fetch(input, init), ...host })
}

function browserStreamSeam(bootstrap?: ResolvedHostBootstrap | undefined): SessionStreamSeam {
  return { ...(bootstrap ?? readHostBootstrap()), fetch: (input, init) => window.fetch(input, init) }
}

/**
 * Provider stack shared by the app and anything that needs the same seams in
 * tests: Platform, queries, the F2.1 Api/event-stream seam, and the F1.4
 * dialog/toast hosts. The close label of the toast host is i18n-owned. The
 * F7.4 desktop integration mounts inside the Api seam — invisible in the
 * browser (no bridge, capability off).
 */
export function AppProviders({
  api,
  bootstrap,
  children,
  events,
  platform,
}: AppProps & { children: ReactNode }) {
  const { t } = useTranslation()
  const resolvedApi = useMemo(() => api ?? browserApi(bootstrap), [api, bootstrap])
  const streamSeam = useMemo(() => events?.seam ?? browserStreamSeam(bootstrap), [events?.seam, bootstrap])
  return (
    <PlatformProvider platform={platform}>
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={resolvedApi}>
          <SessionStreamProvider seam={streamSeam} connect={events?.connect}>
            <DesktopIntegration />
            <DialogHost>
              <ToastHost labels={{ close: t('app.common.close') }}>{children}</ToastHost>
            </DialogHost>
          </SessionStreamProvider>
        </ApiProvider>
      </QueryClientProvider>
    </PlatformProvider>
  )
}

export function App({ api, bootstrap, events, platform, startup }: AppProps) {
  const router = useMemo(() => createAppRouter(), [])
  const gateSeams = useMemo(
    () => ({ host: startup?.host, retryLimit: startup?.retryLimit, retryDelayMs: startup?.retryDelayMs }),
    [startup?.host, startup?.retryLimit, startup?.retryDelayMs],
  )
  return (
    <AppProviders api={api} bootstrap={bootstrap} events={events} platform={platform}>
      {/* F6.1: the gate holds the router back until /health (then
          /setup/status) answers; the root route's beforeLoad then routes
          needs-setup verdicts to /setup. */}
      <StartupGate {...gateSeams}>
        <RouterProvider router={router} />
      </StartupGate>
    </AppProviders>
  )
}
