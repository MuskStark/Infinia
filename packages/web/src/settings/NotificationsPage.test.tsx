/*
 * U6 notifications page (specs/web/SPEC.md R87): three cards, no in-page
 * heading. 〔2026-12-13 补 · 用户令「灰色设置全部可调」〕 the remaining rows are
 * wired to the `ext.notifications` group (specs/settings R40) — the old
 * "rendered at the default and disabled" expectations were REPLACED by
 * wired-behaviour ones, and the rows whose producers do not exist (官方 /
 * 备份 / 知识库 / 小程序通知) are asserted GONE. U11 (R87 amendment): the
 * page-tail Infinia card keeps this project's own popup toggles
 * (`notifications.approvalWaiting` / `notifications.runFailed`).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { initI18n } from '../i18n/index.js'
import { NotificationsPage } from './NotificationsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  client: {},
  system: { dataDir: '/data', version: '1.2.0' },
}

function renderPage(): { requests: RecordedRequest[] } {
  const record: RecordedRequest[] = []
  // Stateful for the wired cards (E266): `ext.notifications` replaces whole.
  let current: SettingsDocument = DOC
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/settings') {
      if (request.method === 'PATCH') {
        const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
        current = { ...current, ...body } as SettingsDocument
      }
      return jsonResponse(200, current)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <ApiProvider api={api}>
          <NotificationsPage />
        </ApiProvider>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record }
}

const CARD_IDS = ['notifications-center-card', 'notifications-usage-card', 'notifications-popups-card'] as const

describe('NotificationsPage (U6 · specs/web R87)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', () => {
    renderPage()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the three cards in the upstream order and no page heading (E180)', () => {
    renderPage()
    const cards = CARD_IDS.map((id) => screen.getByTestId(id))
    for (let i = 0; i < cards.length - 1; i += 1) {
      const before = cards[i]!.compareDocumentPosition(cards[i + 1]!)
      expect(before & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    const titles = cards.map((card) => card.textContent)
    expect(titles[0]!.includes('通知中心')).toBe(true)
    expect(titles[1]!.includes('用量')).toBe(true)
    expect(titles[2]!.includes('系统弹窗')).toBe(true)
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('renders the centre rows at the upstream defaults, wired; 官方 is retired (E266)', async () => {
    const { requests } = renderPage()
    for (const name of ['系统', '用量']) {
      const sw = await screen.findByRole('switch', { name })
      expect(sw.getAttribute('aria-checked')).toBe('true')
      expect(sw.hasAttribute('disabled')).toBe(false)
    }
    const sound = screen.getByRole('switch', { name: '完成提示音' })
    expect(sound.getAttribute('aria-checked')).toBe('false')
    expect(sound.hasAttribute('disabled')).toBe(false)
    // 官方 has no producer in this repo — the row is retired (R87 补).
    expect(screen.queryByRole('switch', { name: '官方' })).toBeNull()
    fireEvent.click(sound)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')['ext.notifications']).toEqual({
        centerSystem: true,
        centerUsage: true,
        dailyBudgetTokens: null,
        dailyThreshold: 80,
        completionSound: true,
        popupsMaster: false,
        popupTurnCompleted: false,
        popupUsage: false,
        popupUpdate: false,
      })
    })
  })

  it('the budget field commits on blur as tokens and the threshold clamps [1,100] (E266)', async () => {
    const { requests } = renderPage()
    const budget = (await screen.findByLabelText('每日 token 预算 (k)')) as HTMLInputElement
    expect(budget.value).toBe('')
    expect(budget.hasAttribute('disabled')).toBe(false)
    const threshold = screen.getByLabelText('提醒阈值（%）') as HTMLInputElement
    expect(threshold.value).toBe('80')
    expect(threshold.hasAttribute('disabled')).toBe(false)
    fireEvent.change(budget, { target: { value: '100' } })
    fireEvent.blur(budget)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')['ext.notifications'].dailyBudgetTokens).toBe(100_000)
    })
    fireEvent.change(threshold, { target: { value: '60' } })
    fireEvent.blur(threshold)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(2)
      expect(JSON.parse(patches[1]!.bodyText ?? '{}')['ext.notifications'].dailyThreshold).toBe(60)
    })
  })

  it('the popups card wires master + three children and gates them; retired rows are gone (E266)', async () => {
    const { requests } = renderPage()
    const master = await screen.findByRole('switch', { name: '系统弹窗' })
    expect(master.getAttribute('aria-checked')).toBe('false')
    expect(master.hasAttribute('disabled')).toBe(false)
    // 备份 / 知识库 / 小程序通知 have no producers in this repo — retired.
    for (const name of ['备份', '知识库', '小程序通知（所有小程序）']) {
      expect(screen.queryByRole('switch', { name })).toBeNull()
    }
    // Master off → the three children render off and disabled with a hint.
    for (const name of ['对话完成通知', '用量弹窗', '应用更新']) {
      const sw = screen.getByRole('switch', { name })
      expect(sw.getAttribute('aria-checked')).toBe('false')
      expect(sw.hasAttribute('disabled')).toBe(true)
    }
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
    fireEvent.click(master)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')['ext.notifications'].popupsMaster).toBe(true)
    })
    const update = screen.getByRole('switch', { name: '应用更新' })
    expect(update.hasAttribute('disabled')).toBe(false)
    fireEvent.click(update)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(2)
      expect(JSON.parse(patches[1]!.bodyText ?? '{}')['ext.notifications'].popupUpdate).toBe(true)
    })
  })
})

/*
 * U11 (specs/web/SPEC.md R87 amendment · E196): the page-tail Infinia card
 * re-homes the old F4.8 popup toggles — 审批等待 / 运行失败, default on,
 * same client keys, same wholesale-`client` PATCH discipline.
 */
describe('NotificationsPage Infinia card (U11 · R87 amendment)', () => {
  const DOC_WITH_CLIENT = (client: SettingsDocument['client']): SettingsDocument => ({
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    // specs/projects R9 (card P1): the new settings group.
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client,
    system: { dataDir: '/data', version: '1.2.0' },
  })

  function renderWithClient(record: RecordedRequest[], client: SettingsDocument['client']): void {
    const { api } = createFakeApi((request) => {
      record.push(request)
      if (request.url.pathname === '/api/v1/settings') {
        return jsonResponse(200, DOC_WITH_CLIENT(client))
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <ApiProvider api={api}>
            <NotificationsPage />
          </ApiProvider>
        </ToastHost>
      </QueryClientProvider>,
    )
  }

  it('renders last, titled Infinia, both toggles on and enabled by default', () => {
    renderWithClient([], {})
    const card = screen.getByTestId('notifications-infinia-card')
    expect(card.textContent!.startsWith('Infinia')).toBe(true)
    const popups = screen.getByTestId('notifications-popups-card')
    expect(popups.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const name of ['审批等待', '运行失败']) {
      const sw = screen.getByRole('switch', { name })
      expect(sw.getAttribute('aria-checked')).toBe('true')
      expect(sw.hasAttribute('disabled')).toBe(false)
    }
  })

  it('renders persisted off toggles unchecked', async () => {
    renderWithClient([], { 'notifications.approvalWaiting': false })
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: '审批等待' }).getAttribute('aria-checked')).toBe('false')
    })
    expect(screen.getByRole('switch', { name: '运行失败' }).getAttribute('aria-checked')).toBe('true')
  })

  it('toggling 审批等待 off saves notifications.approvalWaiting without clobbering siblings (E196)', async () => {
    const record: RecordedRequest[] = []
    renderWithClient(record, { 'notifications.runFailed': false })
    fireEvent.click(screen.getByRole('switch', { name: '审批等待' }))
    await waitFor(() => {
      const patches = record.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      const body = JSON.parse(patches[0]!.bodyText ?? '{}')
      expect(body.client['notifications.approvalWaiting']).toBe(false)
      // Wholesale `client` merge keeps the sibling keys (S-14 R4).
      expect(body.client['notifications.runFailed']).toBe(false)
    })
  })

  it('toggling 运行失败 saves notifications.runFailed (E196)', async () => {
    const record: RecordedRequest[] = []
    renderWithClient(record, {})
    fireEvent.click(screen.getByRole('switch', { name: '运行失败' }))
    await waitFor(() => {
      const patches = record.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}').client['notifications.runFailed']).toBe(false)
    })
  })
})
