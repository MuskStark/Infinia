// F7.4 system integration: approval-waiting and run-failure notifications
// surface as system notifications through the `notify` channel (gated by the
// per-type toggles), and the tray/Dock unread badge (`setUnreadCount`) tracks
// the notification unread count. Both run only against the desktop bridge.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi, type Mock } from 'vitest'
import type { Event } from '@infinia/v2-client'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'
import { ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../chat/session/api.js'
import {
  createEventPump,
  createFakeApi,
  jsonResponse,
  type EventPump,
  type FetchHandler,
} from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import {
  type DesktopCapabilities,
  type DesktopUpdateState,
  type InfiniaDesktopBridge,
} from '../platform/desktopBridge.js'
import { DesktopIntegration } from './DesktopIntegration.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  delete (window as { infiniaDesktop?: unknown }).infiniaDesktop
})

function desktopBridge(): InfiniaDesktopBridge & { setUnreadCount: Mock; setDesktopSettings: Mock; setPowerSaveBlocked: Mock } {
  const noop = vi.fn(() => Promise.resolve())
  return {
    bootstrap: vi.fn(() => Promise.resolve({ token: 'tok', port: 53123, pid: 1 })),
    pickFiles: vi.fn(() => Promise.resolve([])),
    pickDirectory: vi.fn(() => Promise.resolve(null)),
    openExternal: noop,
    revealInFolder: vi.fn(() => Promise.resolve(true)),
    copyImageToClipboard: noop,
    copyText: noop,
    notify: noop,
    windowControls: vi.fn(() => ({ minimize: noop, maximize: noop, close: noop })),
    restartBackend: noop,
    updateCheck: vi.fn((): Promise<DesktopUpdateState> => Promise.resolve({ currentVersion: '1.0.0', status: 'idle' })),
    capabilities: vi.fn((): DesktopCapabilities => ({ desktop: true, systemNotifications: true, updates: false })),
    setUnreadCount: vi.fn(() => Promise.resolve()),
    adjustZoom: vi.fn(() => Promise.resolve(1)),
    // R29 host extras (specs/desktop R29): settings push + power-save report.
    setDesktopSettings: vi.fn(() => Promise.resolve()),
    setPowerSaveBlocked: vi.fn(() => Promise.resolve()),
    proxyTest: vi.fn(() => Promise.resolve({ ok: true, status: 200 })),
    openDevTools: vi.fn(() => Promise.resolve()),
    onUpdateState: vi.fn(() => () => {}),
    onBackendState: vi.fn(() => () => {}),
  }
}

function notificationEvent(seq: number, title: string, body?: string): Event {
  const payload: Record<string, unknown> = {
    notificationId: `n_${seq}`,
    level: title === 'Run failed' ? 'error' : 'warning',
    title,
  }
  if (body !== undefined) payload.body = body
  return {
    seq,
    ts: '2026-12-01T08:00:00Z',
    sessionId: '',
    turnId: null,
    type: 'notification.created',
    payload,
  } as Event
}

function settingsDoc(client: Record<string, unknown>): SettingsDocument {
  return {
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    // specs/projects R9 (card P1): the new settings group.
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client,
    system: { dataDir: '/data', version: '1.2.0' },
  }
}

interface RenderOptions {
  client?: Record<string, unknown>
  notifications?: Record<string, unknown>[]
  platformDesktop?: boolean
  /** Feature-owned groups the fake server answers with (specs/settings R36). */
  ext?: Record<string, unknown>
}

function renderIntegration(options: RenderOptions = {}): {
  pump: EventPump
  platform: ReturnType<typeof createFakePlatform>
  queryClient: QueryClient
  bridge: InfiniaDesktopBridge
} {
  const pump = createEventPump()
  const bridge = desktopBridge()
  ;(window as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
  const platform = createFakePlatform({ desktop: options.platformDesktop ?? true })
  const doc = { ...settingsDoc(options.client ?? {}), ...(options.ext ?? {}) }
  const handler: FetchHandler = (request) => {
    if (request.url.pathname === '/api/v1/settings') return jsonResponse(200, doc)
    if (request.url.pathname === '/api/v1/notifications') {
      return jsonResponse(200, { items: options.notifications ?? [], nextCursor: null })
    }
    if (request.url.pathname === '/api/v1/notifications/read') {
      return new Response(null, { status: 204 })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  const { api } = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <PlatformProvider platform={platform}>
        <ApiProvider api={api}>
          <ToastHost labels={{ close: '关闭' }}>
            <DesktopIntegration connect={pump.connect} />
          </ToastHost>
        </ApiProvider>
      </PlatformProvider>
    </QueryClientProvider>,
  )
  return { pump, platform, queryClient, bridge }
}

describe('DesktopNotifier (F7.4)', () => {
  it('sends system notifications for approval-waiting and run-failure events', async () => {
    const { pump, platform } = renderIntegration()
    pump.emit(notificationEvent(1, 'Approval required', '编辑 docs/a.md'))
    pump.emit(notificationEvent(2, 'Run failed', 'Run r_1 failed: boom'))
    await waitFor(() => {
      expect(platform.notify).toHaveBeenCalledTimes(2)
    })
    expect(platform.notify).toHaveBeenNthCalledWith(1, 'Approval required', '编辑 docs/a.md')
    expect(platform.notify).toHaveBeenNthCalledWith(2, 'Run failed', 'Run r_1 failed: boom')
  })

  it('ignores notifications of other producers', async () => {
    const { pump, platform } = renderIntegration()
    pump.emit(notificationEvent(3, '随笔通知', 'hello'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(platform.notify).not.toHaveBeenCalled()
  })

  it('respects the per-type toggles in the settings client group', async () => {
    const { pump, platform, queryClient } = renderIntegration({
      client: { 'notifications.approvalWaiting': false },
    })
    // The settings query must land before the events arrive — the toggles
    // gate the notify call, not the stream.
    await waitFor(() => {
      expect(queryClient.getQueryData(['settings'])).toBeTruthy()
    })
    pump.emit(notificationEvent(4, 'Approval required', 'should be muted'))
    pump.emit(notificationEvent(5, 'Run failed', 'still forwarded'))
    await waitFor(() => {
      expect(platform.notify).toHaveBeenCalledTimes(1)
    })
    expect(platform.notify).toHaveBeenCalledWith('Run failed', 'still forwarded')
  })

  it('stays silent on a browser host (no systemNotifications capability)', async () => {
    const { pump, platform } = renderIntegration({ platformDesktop: false })
    pump.emit(notificationEvent(6, 'Approval required', 'browser'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(platform.notify).not.toHaveBeenCalled()
  })
})

describe('TrayBadgeSync (F7.4)', () => {
  it('mirrors the unread count through setUnreadCount and clears it at zero', async () => {
    const { queryClient, bridge } = renderIntegration({
      notifications: [
        { id: 'n_1', level: 'info', title: '未读一', createdAt: '2026-12-01T08:00:00Z' },
        { id: 'n_2', level: 'info', title: '已读', createdAt: '2026-12-01T08:00:00Z', readAt: '2026-12-01T09:00:00Z' },
      ],
    })
    const setUnread = bridge.setUnreadCount
    await waitFor(() => {
      expect(setUnread).toHaveBeenCalledWith(1)
    })
    // The bell's 全部已读 patches the shared cache: every row becomes read and
    // the badge follows without a refetch (same contract as patchNotificationsReadCache).
    const current = queryClient.getQueryData<{ items: Record<string, unknown>[]; nextCursor: string | null }>([
      'notifications',
    ])
    expect(current).not.toBeUndefined()
    queryClient.setQueryData(['notifications'], {
      nextCursor: current?.nextCursor ?? null,
      items: (current?.items ?? []).map((item) => ({ ...item, readAt: '2026-12-01T10:00:00Z' })),
    })
    await waitFor(() => {
      expect(setUnread).toHaveBeenCalledWith(0)
    })
    expect((setUnread as Mock).mock.calls.at(-1)?.[0]).toBe(0)
  })
})

// 〔2026-12-13 补 · specs/desktop R29 / specs/settings R37–R40〕the app-wide
// syncs: the ext.desktop mirror push, the turn-activity power-save report,
// the turn-completed popup and the usage reminder popup — all gated by
// ext.notifications and all degraded without the host extras.
describe('desktop syncs (specs/desktop R29 · specs/settings R40)', () => {
  function turnCompleted(seq: number): Event {
    return {
      seq,
      ts: '2026-12-01T08:00:00Z',
      sessionId: 's_1',
      turnId: `t_${seq}`,
      type: 'turn.completed',
      payload: { sessionId: 's_1', turnId: `t_${seq}`, usage: { inputTokens: 10, outputTokens: 5 } },
    } as Event
  }

  function turnStarted(seq: number): Event {
    return {
      seq,
      ts: '2026-12-01T08:00:00Z',
      sessionId: 's_1',
      turnId: `t_${seq}`,
      type: 'turn.started',
      payload: { sessionId: 's_1', turnId: `t_${seq}` },
    } as Event
  }

  it('DesktopSettingsSync pushes the merged ext.desktop group into the host', async () => {
    const { bridge } = renderIntegration({
      ext: { 'ext.desktop': { trayEnabled: false, proxyMode: 'custom', proxyServer: '127.0.0.1:7890' } },
    })
    await waitFor(() => {
      expect(bridge.setDesktopSettings).toHaveBeenCalled()
    })
    const pushed = (bridge.setDesktopSettings as Mock).mock.calls[0]?.[0] as Record<string, unknown>
    expect(pushed.trayEnabled).toBe(false)
    expect(pushed.proxyMode).toBe('custom')
    expect(pushed.launchOnBoot).toBe(false) // merged defaults
    expect(pushed.showAppEnabled).toBe(true)
  })

  it('TurnActivitySync reports busy to the host and pops the turn-completed notification under the master', async () => {
    const { pump, platform, bridge } = renderIntegration({
      ext: { 'ext.notifications': { popupsMaster: true, popupTurnCompleted: true } },
    })
    await waitFor(() => {
      expect(bridge.setDesktopSettings).toHaveBeenCalled()
    })
    pump.emit(turnStarted(1))
    await waitFor(() => {
      expect(bridge.setPowerSaveBlocked).toHaveBeenCalledWith(true)
    })
    pump.emit(turnCompleted(1))
    await waitFor(() => {
      expect(bridge.setPowerSaveBlocked).toHaveBeenCalledWith(false)
    })
    await waitFor(() => {
      expect(platform.notify).toHaveBeenCalledWith('Turn completed')
    })
  })

  it('no turn-completed popup while the master is off (the default)', async () => {
    const { pump, platform } = renderIntegration()
    pump.emit(turnStarted(1))
    pump.emit(turnCompleted(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(platform.notify).not.toHaveBeenCalled()
  })

  it('a usage notification pops under 用量弹窗 + the master, and not otherwise', async () => {
    const on = renderIntegration({ ext: { 'ext.notifications': { popupsMaster: true, popupUsage: true } } })
    // The policy must land before the event arrives (defaults gate it off).
    await waitFor(() => {
      expect(on.bridge.setDesktopSettings).toHaveBeenCalled()
    })
    on.pump.emit(notificationEvent(1, 'Daily usage threshold reached'))
    await waitFor(() => {
      expect(on.platform.notify).toHaveBeenCalledWith('Daily usage threshold reached', undefined)
    })
    const off = renderIntegration({ ext: { 'ext.notifications': { popupsMaster: true, popupUsage: false } } })
    await waitFor(() => {
      expect(off.bridge.setDesktopSettings).toHaveBeenCalled()
    })
    off.pump.emit(notificationEvent(2, 'Daily usage threshold reached'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(off.platform.notify).not.toHaveBeenCalled()
  })
})
