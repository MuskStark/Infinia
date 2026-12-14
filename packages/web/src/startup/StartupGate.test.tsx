/*
 * Startup gate acceptance (card F6.1): the waiting boot screen covers the
 * app while /health is in flight; a healthy server with needsSetup=false
 * releases the children; a failing server shows the reason with a retry
 * button and stops auto-retrying after the configured number of consecutive
 * failures (the manual retry resets the count and recovers); a host
 * injection with an empty token shows the "open from the app" notice and
 * sends no requests; a wholly absent injection is the documented dev
 * fallback and proceeds. The needs-setup redirect itself is router-side
 * (root beforeLoad) and is verified here against the real route table.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'

import { ApiProvider } from '../chat/session/api.js'
import { initI18n } from '../i18n/index.js'
import { hangingJsonResponse } from '../chat/header/harness.js'
import { renderChatRoute, createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { StartupGate } from './StartupGate.js'
import { setStartupVerdict } from './verdict.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  // Every test starts from a pristine gate verdict.
  setStartupVerdict('pending')
})

afterEach(cleanup)

const HOSTED = (): { baseUrl: string; token: string } => ({ baseUrl: 'http://127.0.0.1:8787', token: 't' })

function healthCalls(requests: { url: URL }[]): number {
  return requests.filter((request) => request.url.pathname === '/api/v1/health').length
}

function renderGate(
  handler: FetchHandler,
  options: { host?: () => { baseUrl: string; token: string } | undefined; retryLimit?: number } = {},
): { requests: { url: URL; method: string; bodyText: string | null }[] } {
  const fake = createFakeApi(handler)
  render(
    <ApiProvider api={fake.api}>
      <StartupGate host={options.host ?? HOSTED} retryLimit={options.retryLimit ?? 3} retryDelayMs={0}>
        <div>app-under-gate-ready</div>
      </StartupGate>
    </ApiProvider>,
  )
  return { requests: fake.requests }
}

describe('StartupGate', () => {
  it('shows the boot screen while /health is in flight and mounts nothing', async () => {
    // A body that never arrives: the request stays in flight for the whole test.
    const { requests } = renderGate(() => hangingJsonResponse(200).response)
    expect(await screen.findByText('正在启动本地服务')).toBeTruthy()
    expect(screen.queryByText('app-under-gate-ready')).toBeNull()
    expect(healthCalls(requests)).toBe(1)
  })

  it('mounts the app after health answers ok and setup is not needed', async () => {
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/health') {
        return jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
      }
      if (request.url.pathname === '/api/v1/setup/status') return jsonResponse(200, { needsSetup: false })
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    renderGate(handler)
    expect(await screen.findByText('app-under-gate-ready')).toBeTruthy()
  })

  it('shows the failure reason with retry and stops auto-retry after the limit', async () => {
    let failing = true
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/health') {
        if (failing) return jsonResponse(500, { error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'db is locked' } })
        return jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
      }
      if (request.url.pathname === '/api/v1/setup/status') return jsonResponse(200, { needsSetup: false })
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const { requests } = renderGate(handler, { retryLimit: 2 })

    // First failure, one scheduled auto-retry (delay 0), then it stops.
    expect(await screen.findByText('本地服务没有启动成功')).toBeTruthy()
    await waitFor(() => expect(healthCalls(requests)).toBe(2))
    expect(screen.getByText('已自动重试 2 次，仍然失败。')).toBeTruthy()
    expect(screen.getByText('db is locked')).toBeTruthy()
    // Give any (wrong) extra auto-retry a chance to fire; none must.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(healthCalls(requests)).toBe(2)

    // Manual retry resets the consecutive count and recovers once healthy.
    failing = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('app-under-gate-ready')).toBeTruthy()
    expect(healthCalls(requests)).toBe(3)
  })

  it('shows the no-token notice and sends no requests when the host token is empty', () => {
    const handler: FetchHandler = () =>
      jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
    const { requests } = renderGate(handler, { host: () => ({ baseUrl: 'http://127.0.0.1:8787', token: '' }) })
    expect(screen.getByText('请从应用内打开')).toBeTruthy()
    expect(screen.queryByText('app-under-gate-ready')).toBeNull()
    expect(requests.length).toBe(0)
  })

  it('proceeds when the host injected nothing at all (loopback dev fallback)', async () => {
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/health') {
        return jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
      }
      if (request.url.pathname === '/api/v1/setup/status') return jsonResponse(200, { needsSetup: false })
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    renderGate(handler, { host: () => undefined })
    expect(await screen.findByText('app-under-gate-ready')).toBeTruthy()
  })

  it('redirects to /setup when the verdict is needs-setup (root beforeLoad)', async () => {
    setStartupVerdict('needs-setup')
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/providers') return jsonResponse(200, { items: [], nextCursor: null })
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const harness = renderChatRoute('/', { handler })
    expect(await screen.findByRole('heading', { name: '欢迎使用 Infinia' })).toBeTruthy()
    // The wizard renders outside the shell: no nav rail landmark.
    expect(screen.queryByRole('navigation')).toBeNull()
    harness.unmount()
  })

  it('keeps the normal shell when the verdict is ready', async () => {
    setStartupVerdict('ready')
    // R109 (card U17): the shell's `/` boots into the empty session, so the
    // ready world carries one and answers its detail.
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/settings') {
        return jsonResponse(200, {
          appearance: { theme: 'light', language: 'zh', fontSize: 14 },
          chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
          client: {},
          system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
        })
      }
      if (request.url.pathname === '/api/v1/sessions') {
        return jsonResponse(200, {
          items: [
            {
              id: 's_empty', title: '', model: null, sandbox: 'workspace-write', approvalPolicy: 'on-request',
              pinned: false, archived: false, status: 'idle',
              createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z',
            },
          ],
          nextCursor: null,
        })
      }
      if (request.url.pathname === '/api/v1/sessions/s_empty') {
        return jsonResponse(200, {
          id: 's_empty', title: '', model: null, sandbox: 'workspace-write', approvalPolicy: 'on-request',
          pinned: false, archived: false, status: 'idle',
          createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z',
        })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const harness = renderChatRoute('/', { handler })
    expect(await screen.findByRole('heading', { name: '新会话' })).toBeTruthy()
    harness.unmount()
  })
})
