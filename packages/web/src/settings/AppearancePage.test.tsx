// U2 appearance page (specs/web/SPEC.md R71): the page replicates Cherry
// Studio's AppearanceSettings 1:1 — theme preview cards, primary colour
// picker, zoom and the display/font rows, then the chat preference cards.
// Theme, accent colour, zoom and the message font-size slider apply locally
// the moment they are used and — with an Api provider — persist to
// PATCH /settings. Renders bare (no Api) for the local-effect assertions,
// with a fake Api for the PATCH ones.
//
// Card U21 (R151) rewrote the formerly-disabled rows: every remaining control
// is enabled and drives a real consumer through the chatPrefs store, the
// rows without a product behaviour are gone (R151 ③), and each change
// persists through the client-group seam (E268–E272). The old
// "renders disabled" tests were replaced by these — they encoded the old
// rendered-not-wired behaviour the user ordered away.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import i18next from 'i18next'
import { ToastHost } from '@infinia/v2-ui'

import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { ApiProvider } from '../chat/session/api.js'
import { initI18n } from '../i18n/index.js'
import { applyTheme, useThemeStore } from '../state/theme.js'
import { useFontScaleStore } from '../state/fontScale.js'
import { useAccentColorStore } from '../state/accentColor.js'
import { useZoomStore } from '../state/zoom.js'
import { CHAT_PREF_KEYS, useChatPrefsStore } from '../state/chatPrefs.js'
import { AppearancePage } from './AppearancePage.js'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  applyTheme('light')
  useThemeStore.getState().setTheme('light')
  useFontScaleStore.getState().setFontScale('default')
  useAccentColorStore.getState().setAccentColor(null)
  useZoomStore.getState().setZoom(1)
  // R151: the chat-preference family resets too (localStorage persistence
  // would otherwise bleed one test's choice into the next).
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
  const root = document.documentElement
  delete document.documentElement.dataset.fontScale
  delete document.documentElement.dataset.codeFont
  root.style.removeProperty('--accent')
  root.style.removeProperty('zoom')
  root.style.removeProperty('font-family')
  root.style.removeProperty('--code-font-family')
  document.getElementById('infinia-custom-css')?.remove()
  void i18next.changeLanguage('zh')
})

function renderBare(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <AppearancePage />
      </ToastHost>
    </QueryClientProvider>,
  )
}

const settingsHandler =
  (record: RecordedRequest[]) =>
  (request: RecordedRequest): Response => {
    record.push(request)
    if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
      return jsonResponse(200, {
        appearance: { theme: 'dark', language: 'zh', fontSize: 14 },
        chat: { defaultModelId: null, defaultSandbox: 'read-only' },
        client: {},
        system: { dataDir: '/tmp', version: '0' },
      })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }

function renderWithApi(record: RecordedRequest[]): void {
  const api = createFakeApi(settingsHandler(record)).api
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <ApiProvider api={api}>
          <AppearancePage />
        </ApiProvider>
      </ToastHost>
    </QueryClientProvider>,
  )
}

describe('AppearancePage (U2 · specs/web R71)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', () => {
    renderBare()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the three theme previews with the active one pressed', () => {
    renderBare()
    for (const label of ['浅色', '深色', '系统']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }
    expect(screen.getByRole('button', { name: '浅色' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '深色' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('clicking 深色 paints the document dark immediately', () => {
    renderBare()
    fireEvent.click(screen.getByRole('button', { name: '深色' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(useThemeStore.getState().theme).toBe('dark')
    expect(screen.getByRole('button', { name: '深色' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('picking a theme colour applies the accent variable on the root', () => {
    renderBare()
    fireEvent.click(screen.getByRole('button', { name: '#EF4444' }))
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#EF4444')
    expect(screen.getByDisplayValue('#EF4444')).toBeTruthy()
    expect(useAccentColorStore.getState().accentColor).toBe('#EF4444')
  })

  it('typing a hex colour commits on blur and normalises to uppercase', () => {
    renderBare()
    const hex = screen.getByLabelText('主题颜色（十六进制）')
    fireEvent.change(hex, { target: { value: '123456' } })
    fireEvent.blur(hex)
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#123456')
    expect(useAccentColorStore.getState().accentColor).toBe('#123456')
  })

  it('zoom steps in 10% increments, clamps, and resets back to 100%', () => {
    renderBare()
    expect(screen.getByText('100%')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '放大' }))
    expect(screen.getByText('110%')).toBeTruthy()
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1.1')
    for (let i = 0; i < 9; i += 1) fireEvent.click(screen.getByRole('button', { name: '缩小' }))
    expect(screen.getByText('50%')).toBeTruthy()
    // The clamp holds below 50%.
    fireEvent.click(screen.getByRole('button', { name: '缩小' }))
    expect(screen.getByText('50%')).toBeTruthy()
    // Non-default zoom shows the reset control.
    fireEvent.click(screen.getByRole('button', { name: '重置' }))
    expect(screen.getByText('100%')).toBeTruthy()
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('')
  })

  it('the message font-size slider applies the tier and persists the exact value', async () => {
    const record: RecordedRequest[] = []
    renderWithApi(record)
    const thumb = screen.getByRole('slider', { name: '消息字体大小' })
    expect(thumb.getAttribute('aria-valuenow')).toBe('14')
    for (let i = 0; i < 4; i += 1) fireEvent.keyDown(thumb, { key: 'ArrowRight' })
    await waitFor(() => {
      expect(thumb.getAttribute('aria-valuenow')).toBe('18')
    })
    expect(document.documentElement.dataset.fontScale).toBe('xlarge')
    expect(useFontScaleStore.getState().fontScale).toBe('xlarge')
    await waitFor(() => {
      const patches = record.filter(
        (request) => request.method === 'PATCH' && request.url.pathname === '/api/v1/settings',
      )
      expect(patches.length).toBeGreaterThan(0)
      const last = JSON.parse(patches[patches.length - 1]!.bodyText ?? '{}')
      expect(last).toEqual({ appearance: { fontSize: 18 } })
    })
  })

  it('persists a theme change through PATCH /settings', async () => {
    const record: RecordedRequest[] = []
    renderWithApi(record)
    fireEvent.click(screen.getByRole('button', { name: '深色' }))
    await waitFor(() => {
      const patches = record.filter(
        (request) => request.method === 'PATCH' && request.url.pathname === '/api/v1/settings',
      )
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')).toEqual({ appearance: { theme: 'dark' } })
    })
  })
})

/*
 * U11 (specs/web/SPEC.md R85 amendment · E196): the 输入设置 card's
 * 发送快捷键 row binds the `general.sendKey` client key and persists through
 * patchClientKeys (wholesale `client` merge). 〔R151 · card U21〕the
 * neighbouring rows without a product behaviour are removed (换行快捷键、
 * 引导快捷键、删除消息前确认), not left disabled.
 */
describe('AppearancePage 发送快捷键 (U11 · R85 amendment)', () => {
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
    // A stateful fake server: PATCH replaces the served client group so the
    // invalidation refetch renders the saved value.
    let saved: SettingsDocument['client'] = client
    const { api } = createFakeApi((request) => {
      record.push(request)
      if (request.method === 'GET' && request.url.pathname === '/api/v1/settings') {
        return jsonResponse(200, DOC_WITH_CLIENT(saved))
      }
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
        saved = JSON.parse(request.bodyText ?? '{}').client as SettingsDocument['client']
        return jsonResponse(200, DOC_WITH_CLIENT(saved))
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <ApiProvider api={api}>
            <AppearancePage />
          </ApiProvider>
        </ToastHost>
      </QueryClientProvider>,
    )
  }

  it('the send-shortcut select is enabled; the removed neighbour rows are gone (R151 ③)', () => {
    renderBare()
    const send = screen.getByRole('combobox', { name: '发送快捷键' })
    expect(send.hasAttribute('disabled')).toBe(false)
    expect(send.textContent).toContain('Enter')
    // The rows without a backing product behaviour do not render at all.
    expect(screen.queryByRole('combobox', { name: '换行快捷键' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: '引导快捷键' })).toBeNull()
    expect(screen.queryByRole('switch', { name: '删除消息前确认' })).toBeNull()
  })

  it('renders the persisted general.sendKey value', async () => {
    const record: RecordedRequest[] = []
    renderWithClient(record, { 'general.sendKey': 'modEnter' })
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '发送快捷键' }).textContent).toContain('+ Enter')
    })
  })

  it('picking Ctrl + Enter saves general.sendKey without clobbering sibling client keys (E196)', async () => {
    const record: RecordedRequest[] = []
    renderWithClient(record, { 'shortcuts.bindings': { palette: 'k' } })
    const trigger = screen.getByRole('combobox', { name: '发送快捷键' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    const option = await screen.findByRole('option', { name: 'Ctrl + Enter' })
    fireEvent.click(option)
    await waitFor(() => {
      const patches = record.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      const body = JSON.parse(patches[0]!.bodyText ?? '{}')
      expect(body.client['general.sendKey']).toBe('modEnter')
      // Wholesale `client` merge keeps the sibling keys (S-14 R4).
      expect(body.client['shortcuts.bindings']).toEqual({ palette: 'k' })
    })
    // The select renders the saved value after the invalidation refetch.
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '发送快捷键' }).textContent).toContain('+ Enter')
    })
  })
})

/*
 * Card U21 (specs/web/SPEC.md R151 · E268–E272): the formerly greyed rows are
 * wired — values read the chatPrefs store, changes apply immediately (no
 * reload) and persist through the client-group seam with sibling keys kept.
 */
describe('AppearancePage 偏好接线 (U21 · R151)', () => {
  const DOC_WITH_CLIENT = (client: SettingsDocument['client']): SettingsDocument => ({
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client,
    system: { dataDir: '/data', version: '1.2.0' },
  })

  function renderWithStatefulClient(record: RecordedRequest[], client: SettingsDocument['client'] = {}): void {
    let saved: SettingsDocument['client'] = client
    const { api } = createFakeApi((request) => {
      record.push(request)
      if (request.method === 'GET' && request.url.pathname === '/api/v1/settings') {
        return jsonResponse(200, DOC_WITH_CLIENT(saved))
      }
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
        saved = { ...saved, ...(JSON.parse(request.bodyText ?? '{}').client as SettingsDocument['client']) }
        return jsonResponse(200, DOC_WITH_CLIENT(saved))
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <ApiProvider api={api}>
            <AppearancePage />
          </ApiProvider>
        </ToastHost>
      </QueryClientProvider>,
    )
  }

  function lastClientPatch(record: RecordedRequest[]): Record<string, unknown> {
    const patches = record.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
    const last = patches[patches.length - 1]
    return JSON.parse(last?.bodyText ?? '{}').client as Record<string, unknown>
  }

  // E268 ①: 右键菜单样式 + 对话列表位置; the removed 任务列表位置 row.
  it('menu style and list position drive the store and persist with sibling keys (E268)', async () => {
    const record: RecordedRequest[] = []
    renderWithStatefulClient(record, { 'shortcuts.bindings': { palette: 'k' } })
    const menu = screen.getByRole('radiogroup', { name: '右键菜单样式' })
    const native = Array.from(menu.querySelectorAll('button')).find((b) => b.textContent === '原生')
    expect(native?.hasAttribute('disabled')).toBe(false)
    fireEvent.click(native!)
    expect(useChatPrefsStore.getState().prefs.menuStyle).toBe('native')
    await waitFor(() => {
      const patch = lastClientPatch(record)
      expect(patch[CHAT_PREF_KEYS.menuStyle]).toBe('native')
      // Wholesale merge keeps the sibling keys (S-14 R4).
      expect(patch['shortcuts.bindings']).toEqual({ palette: 'k' })
    })
    const position = screen.getByRole('radiogroup', { name: '对话列表位置' })
    const right = Array.from(position.querySelectorAll('button')).find((b) => b.textContent === '右侧')
    fireEvent.click(right!)
    expect(useChatPrefsStore.getState().prefs.chatListPosition).toBe('right')
    await waitFor(() => {
      expect(lastClientPatch(record)[CHAT_PREF_KEYS.chatListPosition]).toBe('right')
    })
    // R151 ③: the task-list row does not exist.
    expect(screen.queryByLabelText('任务列表位置')).toBeNull()
  })

  // E268 ②: the two font rows apply on the document root.
  it('the font rows are enabled and apply their stacks on the root (E268)', () => {
    renderBare()
    for (const label of ['全局字体', '代码字体']) {
      expect(screen.getByRole('combobox', { name: label }).hasAttribute('disabled')).toBe(false)
    }
    fireEvent.pointerDown(screen.getByRole('combobox', { name: '全局字体' }), {
      button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1,
    })
    fireEvent.click(screen.getByRole('option', { name: '衬线' }))
    expect(useChatPrefsStore.getState().prefs.globalFont).toBe('serif')
    expect(document.documentElement.style.getPropertyValue('font-family')).toContain('Georgia')
    fireEvent.pointerDown(screen.getByRole('combobox', { name: '代码字体' }), {
      button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1,
    })
    fireEvent.click(screen.getByRole('option', { name: '打字机' }))
    expect(useChatPrefsStore.getState().prefs.codeFont).toBe('typewriter')
    expect(document.documentElement.style.getPropertyValue('--code-font-family')).toContain('Courier')
    expect(document.documentElement.dataset.codeFont).toBe('typewriter')
  })

  // E269: the input card's wired rows and the removed rows.
  it('the input card wires context-usage format and markdown input; removed rows are gone (E269)', async () => {
    const record: RecordedRequest[] = []
    renderWithStatefulClient(record)
    // R151 ③ removals of the input card.
    for (const label of ['换行快捷键', '引导快捷键', '智能体下一问建议', '拼写检查', '显示预估 Token 数', '长文本粘贴为文件', '删除消息前确认']) {
      expect(screen.queryByText(label)).toBeNull()
    }
    const usage = screen.getByRole('combobox', { name: '上下文用量显示格式' })
    expect(usage.hasAttribute('disabled')).toBe(false)
    fireEvent.pointerDown(usage, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    fireEvent.click(await screen.findByRole('option', { name: '精确' }))
    expect(useChatPrefsStore.getState().prefs.contextUsageFormat).toBe('exact')
    await waitFor(() => {
      expect(lastClientPatch(record)[CHAT_PREF_KEYS.contextUsageFormat]).toBe('exact')
    })
    const markdown = screen.getByRole('switch', { name: 'Markdown 渲染输入消息' })
    expect(markdown.hasAttribute('disabled')).toBe(false)
    fireEvent.click(markdown)
    expect(useChatPrefsStore.getState().prefs.markdownInput).toBe(true)
    await waitFor(() => {
      expect(lastClientPatch(record)[CHAT_PREF_KEYS.markdownInput]).toBe(true)
    })
  })

  // R161 (card W-D): the input card's tail row — the composer's idle ghost
  // suggestion, default ON (Cherry preferenceSchemas), off = never requests.
  it('the input-suggestion row toggles and persists chat.promptSuggestion (R161)', async () => {
    const record: RecordedRequest[] = []
    renderWithStatefulClient(record)
    const row = screen.getByRole('switch', { name: '输入建议' })
    expect(row.hasAttribute('disabled')).toBe(false)
    expect(useChatPrefsStore.getState().prefs.promptSuggestion).toBe(true)
    fireEvent.click(row)
    expect(useChatPrefsStore.getState().prefs.promptSuggestion).toBe(false)
    await waitFor(() => {
      expect(lastClientPatch(record)[CHAT_PREF_KEYS.promptSuggestion]).toBe(false)
    })
    fireEvent.click(row)
    expect(useChatPrefsStore.getState().prefs.promptSuggestion).toBe(true)
  })

  // E270: the messages card's wired rows and the removed rows.
  it('the messages card wires its rows; removed rows are gone (E270)', async () => {
    const record: RecordedRequest[] = []
    renderWithStatefulClient(record)
    for (const label of ['多模型回答样式', '保留中间文字', '显示消息大纲']) {
      expect(screen.queryByText(label)).toBeNull()
    }
    for (const label of ['宽布局模式', '拖拽边缘调整对话宽度', '使用衬线字体', '思考内容自动折叠', '默认展开长用户消息', '发送后滚动到最新消息']) {
      const sw = screen.getByRole('switch', { name: label })
      expect(sw.hasAttribute('disabled')).toBe(false)
    }
    fireEvent.click(screen.getByRole('switch', { name: '宽布局模式' }))
    expect(useChatPrefsStore.getState().prefs.wideMode).toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: '使用衬线字体' }))
    expect(useChatPrefsStore.getState().prefs.serifFont).toBe(true)
    await waitFor(() => {
      // One change = one PATCH carrying exactly that key (each row persists
      // itself); folding them shows both keys reached the client group.
      const merged = record
        .filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
        .reduce<Record<string, unknown>>(
          (carry, request) => ({ ...carry, ...(JSON.parse(request.bodyText ?? '{}').client as Record<string, unknown>) }),
          {},
        )
      expect(merged[CHAT_PREF_KEYS.wideMode]).toBe(true)
      expect(merged[CHAT_PREF_KEYS.serifFont]).toBe(true)
    })
    const navigation = screen.getByRole('combobox', { name: '对话导航按钮' })
    fireEvent.pointerDown(navigation, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    fireEvent.click(await screen.findByRole('option', { name: '对话锚点' }))
    expect(useChatPrefsStore.getState().prefs.navigation).toBe('anchor')
    const style = screen.getByRole('combobox', { name: '消息样式' })
    fireEvent.pointerDown(style, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    fireEvent.click(await screen.findByRole('option', { name: '简洁' }))
    expect(useChatPrefsStore.getState().prefs.messageStyle).toBe('plain')
  })

  // E271: the math and code cards.
  it('the math and code cards wire their rows; removed code rows are gone (E271)', async () => {
    const record: RecordedRequest[] = []
    renderWithStatefulClient(record)
    expect(screen.queryByRole('switch', { name: '代码编辑器' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: '代码编辑器主题' })).toBeNull()
    const math = screen.getByRole('switch', { name: '启用 $...$' })
    expect(math.hasAttribute('disabled')).toBe(false)
    expect(math.getAttribute('data-state')).toBe('checked')
    fireEvent.click(math)
    expect(useChatPrefsStore.getState().prefs.mathSingleDollar).toBe(false)
    const codeStyle = screen.getByRole('combobox', { name: '代码风格' })
    fireEvent.pointerDown(codeStyle, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    fireEvent.click(await screen.findByRole('option', { name: 'Catppuccin' }))
    expect(useChatPrefsStore.getState().prefs.codeStyle).toBe('catppuccin')
    for (const label of ['花式代码块', '代码显示行号', '代码块可折叠', '代码块可换行']) {
      const sw = screen.getByRole('switch', { name: label })
      expect(sw.hasAttribute('disabled')).toBe(false)
    }
    fireEvent.click(screen.getByRole('switch', { name: '代码显示行号' }))
    await waitFor(() => {
      const merged = record
        .filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
        .reduce<Record<string, unknown>>(
          (carry, request) => ({ ...carry, ...(JSON.parse(request.bodyText ?? '{}').client as Record<string, unknown>) }),
          {},
        )
      expect(merged[CHAT_PREF_KEYS.mathSingleDollar]).toBe(false)
      expect(merged[CHAT_PREF_KEYS.codeStyle]).toBe('catppuccin')
      expect(merged[CHAT_PREF_KEYS.showLineNumbers]).toBe(true)
    })
  })

  // E272: the code-execution card is gone; custom CSS is live.
  it('custom CSS is editable and applies live; the code-execution card is removed (E272)', async () => {
    const record: RecordedRequest[] = []
    renderWithStatefulClient(record)
    expect(screen.queryByText('代码执行')).toBeNull()
    const css = screen.getByLabelText('自定义 CSS')
    expect(css.hasAttribute('disabled')).toBe(false)
    fireEvent.change(css, { target: { value: 'body { letter-spacing: 1px }' } })
    fireEvent.blur(css)
    expect(document.getElementById('infinia-custom-css')?.textContent).toBe('body { letter-spacing: 1px }')
    await waitFor(() => {
      expect(lastClientPatch(record)[CHAT_PREF_KEYS.customCss]).toBe('body { letter-spacing: 1px }')
    })
    fireEvent.change(css, { target: { value: '' } })
    fireEvent.blur(css)
    expect(document.getElementById('infinia-custom-css')).toBeNull()
  })
})
