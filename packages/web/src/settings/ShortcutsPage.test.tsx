/*
 * Shortcuts page (card U7, specs/web/SPEC.md R91): the wired catalog table,
 * the 数字快捷键 card, re-recording with the conflict refusal (F4.8
 * acceptance), the per-row enable switches, the batch enable/disable-all and
 * the confirm-guarded reset-all.
 * 〔2026-12-13 补 · 用户令「灰色设置全部可调」〕the old "renders disabled"
 * expectations were REPLACED by wired-behaviour ones (specs/web R91
 * 〔2026-12-13 补〕): 10 rows, every badge/switch interactive (the four
 * desktop-only rows degrade in a browser host), the number card saves its
 * mode. The old F4.8 heading/table tests were replaced by the rewrite (no
 * in-page h1, badge table instead of a <table>).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { ShortcutsPage } from './ShortcutsPage.js'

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

/** Dispatches a keydown from document (the capture listens at document). */
function pressCombo(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  document.dispatchEvent(event)
  return event
}

function renderPage(opts: Parameters<typeof createFakePlatform>[0] = {}): { requests: RecordedRequest[] } {
  const record: RecordedRequest[] = []
  // Stateful fake: PATCH merges into the client / ext groups so the refetch
  // keeps the saved state (the real server persists it).
  const client: Record<string, unknown> = {}
  let extDesktop: Record<string, unknown> = {}
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
      const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
      Object.assign(client, body.client as Record<string, unknown>)
      if (body['ext.desktop'] !== undefined) extDesktop = body['ext.desktop'] as Record<string, unknown>
    }
    return jsonResponse(200, { ...DOC, client: { ...client }, 'ext.desktop': { ...extDesktop } })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform(opts)}>
            <ApiProvider api={api}>
              <ShortcutsPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record }
}

/** Opens a radix dropdown trigger (GeneralPage.test 口径). */
function openMenu(trigger: HTMLElement): void {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
}

/** The capture button of one catalog row (Kbd text concatenates, so query by part). */
function badgeOf(rowId: string): HTMLElement {
  const row = document.querySelector(`[data-part="shortcut-row"][data-action="${rowId}"]`)
  if (row === null) throw new Error(`missing shortcut row ${rowId}`)
  const badge = row.querySelector('[data-part="shortcut-key"]')
  if (badge === null) throw new Error(`missing badge in row ${rowId}`)
  return badge as HTMLElement
}

describe('ShortcutsPage (card U7, R91 〔2026-12-13 补〕)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', () => {
    renderPage()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders exactly the 10 wired rows (R91 补): retired rows are gone, every badge is a capture control', async () => {
    renderPage()
    expect(document.querySelector('[data-page="settings-shortcuts"]')).toBeTruthy()
    const rows = document.querySelectorAll('[data-part="shortcut-row"]')
    expect(rows).toHaveLength(10)
    // The retired rows (R104/R106 + the 〔2026-12-13 补〕 retirement) are gone.
    expect(document.querySelector('[data-part="shortcut-row"][data-action="tab.close"]')).toBeNull()
    expect(document.querySelector('[data-part="shortcut-row"][data-action="app.sidebar.toggle"]')).toBeNull()
    expect(document.querySelector('[data-part="shortcut-row"][data-action="topic.rename"]')).toBeNull()
    expect(screen.queryByText('切换左侧边栏')).toBeNull()
    // Every row is wired: badges are capture controls, not inert displays.
    const wired = document.querySelectorAll('[data-part="shortcut-row"][data-wired]')
    expect(wired).toHaveLength(10)
    expect((badgeOf('infinia.palette').getAttribute('data-inert'))).toBeNull()
    // In a browser host the four desktop-only rows render inert: the unbound
    // show-app row shows the bind-first placeholder, the zoom rows the
    // desktop-only hint; their switches are all disabled.
    expect(
      document
        .querySelector('[data-part="shortcut-row"][data-action="app.window.show"] [data-part="shortcut-key"]')
        ?.getAttribute('title'),
    ).toContain('请先绑定快捷键')
    for (const action of ['app.zoom.in', 'app.zoom.out', 'app.zoom.reset']) {
      const cell = document.querySelector(`[data-part="shortcut-row"][data-action="${action}"] [data-part="shortcut-key"]`)
      expect(cell?.getAttribute('data-inert')).toBe('true')
      expect(cell?.getAttribute('title')).toContain('桌面')
    }
    // In a browser host the four desktop-only rows' switches are disabled;
    // the six renderer-side rows are fully interactive (R91 补).
    const switches = screen.getAllByRole('switch')
    expect(switches).toHaveLength(10)
    const disabledSwitches = switches.filter((switchEl) => switchEl.hasAttribute('disabled'))
    expect(disabledSwitches).toHaveLength(4)
  })

  it('rebinds a wired action: clicking its badge then pressing Ctrl+J saves the override', async () => {
    const { requests } = renderPage()
    await screen.findByText('命令面板')
    fireEvent.click(badgeOf('infinia.palette'))
    expect(document.querySelector('[data-part="shortcut-key"][data-capturing="true"]')).toBeTruthy()
    pressCombo({ key: 'j', ctrlKey: true })
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}').client['shortcuts.bindings']).toEqual({ palette: 'j' })
    })
    // The row now offers the reset-to-default undo control (R91).
    expect(await screen.findByRole('button', { name: '重置为默认' })).toBeTruthy()
  })

  it('rejects a conflicting binding with a message and no PATCH', async () => {
    const { requests } = renderPage()
    await screen.findByText('命令面板')
    // The palette row captures Ctrl+F — already 搜索消息's binding.
    fireEvent.click(badgeOf('infinia.palette'))
    pressCombo({ key: 'f', ctrlKey: true })
    await waitFor(() => {
      expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
    })
    const conflict = document.querySelector('[data-part="shortcut-conflict"]')
    expect(conflict?.textContent).toContain('已被「搜索消息」使用')
    // The palette binding stays unchanged after the refusal.
    expect(badgeOf('infinia.palette').getAttribute('data-capturing')).toBeNull()
  })

  it('Esc cancels the capture without saving', async () => {
    const { requests } = renderPage()
    await screen.findByText('命令面板')
    fireEvent.click(badgeOf('infinia.palette'))
    expect(document.querySelector('[data-part="shortcut-key"][data-capturing="true"]')).toBeTruthy()
    pressCombo({ key: 'Escape' })
    await waitFor(() => {
      expect(badgeOf('infinia.palette').getAttribute('data-capturing')).toBeNull()
    })
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
  })

  it('toggling a row switch persists shortcuts.enabled and re-enabling drops the key', async () => {
    const { requests } = renderPage()
    await screen.findByText('命令面板')
    const row = document.querySelector('[data-part="shortcut-row"][data-action="infinia.palette"]')
    const rowSwitch = row!.querySelector('[role="switch"]') as HTMLElement
    fireEvent.click(rowSwitch)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}').client['shortcuts.enabled']).toEqual({ palette: false })
    })
    fireEvent.click(rowSwitch)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(2)
      expect(JSON.parse(patches[1]!.bodyText ?? '{}').client['shortcuts.enabled']).toEqual({ palette: true })
    })
  })

  it('the enable-all / disable-all menu items batch shortcuts.enabled with one PATCH (E267)', async () => {
    const { requests } = renderPage()
    await screen.findByText('命令面板')
    openMenu(screen.getByTestId('shortcuts-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '全部禁用' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(1)
      const enabled = JSON.parse(patches[0]!.bodyText ?? '{}').client['shortcuts.enabled'] as Record<string, boolean>
      expect(Object.values(enabled).every((state) => state === false)).toBe(true)
    })
    openMenu(screen.getByTestId('shortcuts-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '全部启用' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(2)
      const enabled = JSON.parse(patches[1]!.bodyText ?? '{}').client['shortcuts.enabled'] as Record<string, boolean>
      expect(Object.values(enabled).every((state) => state === true)).toBe(true)
    })
  })

  it('reset-all confirms, then clears every override with one PATCH', async () => {
    const { requests } = renderPage()
    await screen.findByText('命令面板')
    openMenu(screen.getByTestId('shortcuts-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '重置' }))
    // The confirm dialog blocks the reset (nothing saved yet).
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
    fireEvent.click(await screen.findByRole('button', { name: '重置' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}').client['shortcuts.bindings']).toEqual({})
    })
  })

  it('search narrows the table to matching rows', async () => {
    renderPage()
    await screen.findByText('命令面板')
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    const input = document.querySelector<HTMLInputElement>('[data-part="shortcuts-search-input"]')
    expect(input).toBeTruthy()
    fireEvent.change(input!, { target: { value: '界面' } })
    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="shortcut-row"]')).toHaveLength(2)
    })
    expect(screen.getByText('放大界面')).toBeTruthy()
    expect(screen.getByText('缩小界面')).toBeTruthy()
    expect(screen.queryByText('打印')).toBeNull()
  })

  it('the number card saves shortcuts.numberMode (E267)', async () => {
    const { requests } = renderPage()
    await screen.findByText('数字快捷键')
    const trigger = screen.getByTestId('shortcuts-number-select')
    expect(trigger.hasAttribute('disabled')).toBe(false)
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    fireEvent.click(await screen.findByRole('option', { name: '关闭' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}').client['shortcuts.numberMode']).toBe('off')
    })
  })
})
