// 〔2026-12-13 补 · 代码审查〕 roundtrip acceptance for the enabled settings
// controls: change a setting on a page (PATCH carries exactly the control's
// key into a STATEFUL fake server), leave the page (fresh QueryClient — the
// cache cannot answer), come back, and the control shows the persisted
// value. Covers the three `client`-group pages' representative enabled
// controls: general's launch segment, notifications' Infinia toggles and
// shortcuts' re-record. (appearance/chat write the same seam with their own
// keys — their suites pair a PATCH-body test with a persisted-render test;
// dataUsage's 修改目录 is a system-group control covered by DataPage.test's
// save test.)
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { GeneralPage } from './GeneralPage.js'
import { NotificationsPage } from './NotificationsPage.js'
import { ShortcutsPage } from './ShortcutsPage.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  doc = baseDoc()
})

afterEach(cleanup)

let doc: SettingsDocument

function baseDoc(): SettingsDocument {
  return {
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client: {},
    system: { dataDir: '/data', version: '1.2.0' },
  }
}

/** A STATEFUL settings store: PATCH /settings merges the body into `doc`. */
function statefulHandler(record: RecordedRequest[]): (request: RecordedRequest) => Response {
  return (request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/settings') {
      if (request.method === 'PATCH') {
        const body = JSON.parse(request.bodyText ?? '{}') as Partial<SettingsDocument>
        doc = {
          ...doc,
          ...body,
          ...(body.appearance !== undefined ? { appearance: { ...doc.appearance, ...body.appearance } } : {}),
          ...(body.chat !== undefined ? { chat: { ...doc.chat, ...body.chat } } : {}),
          ...(body.client !== undefined ? { client: { ...doc.client, ...body.client } } : {}),
          ...(body.context !== undefined ? { context: { ...doc.context, ...body.context } } : {}),
        }
      }
      return jsonResponse(200, doc)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

function renderPage(page: 'general' | 'notifications' | 'shortcuts'): void {
  const record: RecordedRequest[] = []
  const { api } = createFakeApi(statefulHandler(record))
  const body =
    page === 'general' ? (
      <GeneralPage />
    ) : page === 'notifications' ? (
      <NotificationsPage />
    ) : (
      <ShortcutsPage />
    )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform({ desktop: false })}>
            <ApiProvider api={api}>
              {body}
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
}

describe('enabled settings persist across re-entry', () => {
  it('general: picking 打开上次关闭的会话 survives a fresh page load', async () => {
    renderPage('general')
    fireEvent.click(await screen.findByRole('button', { name: '打开上次关闭的会话' }))
    await waitFor(() => {
      expect(doc.client['general.launchBehavior']).toBe('reopen')
    })
    cleanup()
    renderPage('general')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '打开上次关闭的会话' }).getAttribute('aria-pressed')).toBe('true')
    })
    expect(screen.getByRole('button', { name: '显示新会话页' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('notifications: turning 审批等待 off survives a fresh page load', async () => {
    renderPage('notifications')
    fireEvent.click(await screen.findByRole('switch', { name: '审批等待' }))
    await waitFor(() => {
      expect(doc.client['notifications.approvalWaiting']).toBe(false)
    })
    cleanup()
    renderPage('notifications')
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: '审批等待' }).getAttribute('aria-checked')).toBe('false')
    })
  })

  it('general: typing 12 into 保留最近消息数 survives a fresh page load (E178b)', async () => {
    renderPage('general')
    const field = (await screen.findByLabelText('保留最近消息数')) as HTMLInputElement
    fireEvent.change(field, { target: { value: '12' } })
    fireEvent.blur(field)
    await waitFor(() => {
      expect(doc.context.maxMessages).toBe(12)
    })
    cleanup()
    renderPage('general')
    await waitFor(() => {
      expect((screen.getByLabelText('保留最近消息数') as HTMLInputElement).value).toBe('12')
    })
  })

  it('shortcuts: a re-recorded binding survives a fresh page load', async () => {
    renderPage('shortcuts')
    await screen.findByText('命令面板')
    // Re-record 命令面板 to Ctrl+J: click the row's capture badge, press j.
    const paletteRow = (): Element | null =>
      document.querySelector('[data-part="shortcut-row"][data-action="infinia.palette"]')
    fireEvent.click(paletteRow()!.querySelector('[data-part="shortcut-key"]')!)
    fireEvent(document, new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true }))
    await waitFor(() => {
      expect(doc.client['shortcuts.bindings']).toEqual({ palette: 'j' })
    })
    cleanup()
    renderPage('shortcuts')
    await screen.findByText('命令面板')
    // The persisted binding renders: the palette row shows a J badge.
    await waitFor(() => {
      expect(paletteRow()!.textContent).toContain('j')
    })
  })
})
