/*
 * U6 general page (specs/web/SPEC.md R86): the page replicates Cherry
 * Studio's GeneralSettings 1:1 — eight cards, no in-page heading, every
 * control disabled at the upstream default except the 语言 card's
 * 界面语言 select. That select is the wired row (E179): picking a language
 * goes through changeAppLanguage (bundle + localStorage) and PATCHes
 * appearance.language. Renders with a fake Api for the PATCH assertion.
 * U11 (R86 amendment): a page-tail Infinia card re-homes the old F4.8
 * launch-behaviour and default-workspace rows (E196).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import i18next from 'i18next'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n, LANGUAGE_STORAGE_KEY } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { GeneralPage } from './GeneralPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  void i18next.changeLanguage('zh')
  try {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY)
  } catch {
    // Storage unavailable: nothing to clean.
  }
})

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

function settingsHandler(record: RecordedRequest[]): (request: RecordedRequest) => Response {
  // Stateful for the wired cards: PATCH deep-merges the named `context`
  // group and REPLACES the feature-owned `ext.*` groups whole (specs/settings
  // R35/R36), so the cards re-render the saved document.
  let current: SettingsDocument = DOC
  return (request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/settings') {
      if (request.method === 'PATCH') {
        const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
        current = {
          ...current,
          ...body,
          ...(body.context !== undefined
            ? { context: { ...current.context, ...(body.context as Record<string, unknown>) } }
            : {}),
        } as SettingsDocument
      }
      return jsonResponse(200, current)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

function renderPage(opts: Parameters<typeof createFakePlatform>[0] = {}): { requests: RecordedRequest[] } {
  const record: RecordedRequest[] = []
  const { api } = createFakeApi(settingsHandler(record))
  const platform = createFakePlatform(opts)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={platform}>
            <ApiProvider api={api}>
              <GeneralPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record }
}

const CARD_IDS = [
  'general-language-card',
  'general-startup-card',
  'general-network-card',
  'general-runtime-card',
  'general-context-card',
  'general-retry-card',
  'general-agent-card',
  'general-developer-card',
  'general-infinia-card',
] as const

describe('GeneralPage (U6 · specs/web R86)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', () => {
    renderPage()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the eight upstream cards in order plus the page-tail Infinia card, no heading (E178)', () => {
    renderPage()
    const cards = CARD_IDS.map((id) => screen.getByTestId(id))
    const titles = cards.map((card) => card.textContent)
    expect(titles.some((title) => title?.includes('语言'))).toBe(true)
    expect(titles.some((title) => title?.includes('启动与托盘'))).toBe(true)
    expect(titles.some((title) => title?.includes('网络连接'))).toBe(true)
    expect(titles.some((title) => title?.includes('运行与性能'))).toBe(true)
    expect(titles.some((title) => title?.includes('上下文管理'))).toBe(true)
    expect(titles.some((title) => title?.includes('模型调用重试'))).toBe(true)
    expect(titles.some((title) => title?.includes('智能体行为'))).toBe(true)
    expect(titles.some((title) => title?.includes('开发者选项'))).toBe(true)
    expect(titles[CARD_IDS.length - 1]!.startsWith('Infinia')).toBe(true)
    for (let i = 0; i < cards.length - 1; i += 1) {
      const before = cards[i]!.compareDocumentPosition(cards[i + 1]!)
      expect(before & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('renders the wired language row showing 中文', () => {
    renderPage()
    expect(screen.getByText('界面语言')).toBeTruthy()
    const trigger = screen.getByRole('combobox', { name: '中文' })
    expect(trigger.textContent).toContain('中文')
    expect(trigger.hasAttribute('disabled')).toBe(false)
  })

  it('renders the startup/network/runtime rows at the upstream defaults; a browser host disables the desktop-only rows with a hint (E265)', () => {
    renderPage()
    const checked = ['显示托盘图标', '关闭时最小化到托盘', '允许访问本地网络地址']
    const unchecked = ['开机自动启动', '启动时最小化到托盘', '禁用硬件加速', '运行任务时保持系统唤醒']
    for (const name of checked) {
      const sw = screen.getByRole('switch', { name })
      expect(sw.getAttribute('aria-checked')).toBe('true')
    }
    for (const name of unchecked) {
      const sw = screen.getByRole('switch', { name })
      expect(sw.getAttribute('aria-checked')).toBe('false')
    }
    // The desktop-only rows are legitimately conditional: browser host →
    // disabled with a 桌面端 hint; the rest is interactive.
    for (const name of ['开机自动启动', '显示托盘图标', '启动时最小化到托盘', '关闭时最小化到托盘', '禁用硬件加速', '运行任务时保持系统唤醒']) {
      expect(screen.getByRole('switch', { name }).hasAttribute('disabled')).toBe(true)
    }
    expect(screen.getByRole('switch', { name: '允许访问本地网络地址' }).hasAttribute('disabled')).toBe(false)
    expect(screen.getByRole('combobox', { name: '代理模式' }).hasAttribute('disabled')).toBe(false)
    expect(screen.getByRole('button', { name: '测试连接' }).hasAttribute('disabled')).toBe(true)
  })

  it('a desktop host patches the whole ext.desktop group per change (E265; specs/settings R37)', async () => {
    const record: RecordedRequest[] = []
    const { api } = createFakeApi(settingsHandler(record))
    const platform = createFakePlatform({ desktop: true })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={platform}>
              <ApiProvider api={api}>
                <GeneralPage />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('switch', { name: '开机自动启动' }))
    await waitFor(() => {
      const patches = record.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      const group = JSON.parse(patches[0]!.bodyText ?? '{}')['ext.desktop'] as Record<string, unknown>
      // The whole merged group rides along (R36: no deep merge).
      expect(group.launchOnBoot).toBe(true)
      expect(group.trayEnabled).toBe(true)
      expect(group.proxyMode).toBe('system')
      expect(group.showAppKey).toBe('')
      expect(group.showAppEnabled).toBe(true)
    })
    expect(screen.getByRole('switch', { name: '开机自动启动' }).getAttribute('aria-checked')).toBe('true')
  })

  it('renders the context management rows at the upstream defaults, wired to the context group (E178 + E178b 〔2026-12-13 修订〕)', () => {
    renderPage()
    const enabled = screen.getByRole('switch', { name: '启用上下文管理' })
    expect(enabled.getAttribute('aria-checked')).toBe('true')
    expect(enabled.hasAttribute('disabled')).toBe(false)
    const maxMessages = screen.getByLabelText('保留最近消息数') as HTMLInputElement
    expect(maxMessages.value).toBe('')
    expect(maxMessages.getAttribute('placeholder')).toBe('不限制')
    expect(maxMessages.hasAttribute('disabled')).toBe(false)
    expect((screen.getByLabelText('工具输出截断阈值(字符)') as HTMLInputElement).value).toBe('50000')
    expect(screen.getByRole('switch', { name: '自动压缩' }).getAttribute('aria-checked')).toBe('true')
    expect((screen.getByLabelText('压缩触发阈值') as HTMLInputElement).value).toBe('80')
    expect(screen.getByText('跟随当前模型')).toBeTruthy()
  })

  it('wires the retry / agent / developer cards (E265); the retired 提交署名 row is gone', async () => {
    const { requests } = renderPage()
    const retry = await screen.findByRole('switch', { name: '启用重试' })
    expect(retry.getAttribute('aria-checked')).toBe('false')
    expect(retry.hasAttribute('disabled')).toBe(false)
    // Master off → the child rows stay hidden (upstream folding).
    expect(screen.queryByLabelText('最大重试次数')).toBeNull()
    fireEvent.click(retry)
    await waitFor(() => {
      expect((screen.getByLabelText('最大重试次数') as HTMLInputElement).value).toBe('3')
    })
    expect(screen.getByRole('switch', { name: '指数退避' }).getAttribute('aria-checked')).toBe('true')
    // Both the context card and the retry fallback select render the label.
    expect(screen.getAllByText('跟随当前模型').length).toBeGreaterThanOrEqual(2)
    const retryPatches = requests.filter((r) => r.method === 'PATCH')
    expect(retryPatches).toHaveLength(1)
    expect(JSON.parse(retryPatches[0]!.bodyText ?? '{}')['ext.retry']).toEqual({
      enabled: true,
      maxRetries: 3,
      exponentialBackoff: true,
      fallbackModel: null,
    })
    // Reply language: follow + disabled custom input until 自定义 is picked.
    expect(screen.getByText('跟随会话语言')).toBeTruthy()
    expect((screen.getByLabelText('自定义回复语言') as HTMLInputElement).hasAttribute('disabled')).toBe(true)
    // The 提交署名 row is retired (no git-commit feature to attribute).
    expect(screen.queryByRole('switch', { name: '提交署名' })).toBeNull()
    // Developer mode: off, interactive; toggling reveals the DevTools row
    // (browser host → the hint text, no button).
    const dev = screen.getByRole('switch', { name: '启用开发者模式' })
    expect(dev.getAttribute('aria-checked')).toBe('false')
    expect(dev.hasAttribute('disabled')).toBe(false)
    fireEvent.click(dev)
    expect(await screen.findByText('请使用浏览器自带的开发者工具。')).toBeTruthy()
  })

  it('patches one deep-merged context field per change (E178b)', async () => {
    const { requests } = renderPage()
    fireEvent.click(await screen.findByRole('switch', { name: '自动压缩' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')).toEqual({ context: { compressEnabled: false } })
    })
    // The control follows the refetched document, a moment after the PATCH.
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: '自动压缩' }).getAttribute('aria-checked')).toBe('false')
    })
    // The untouched fields keep their values (the fake server merges shallowly).
    expect((screen.getByLabelText('工具输出截断阈值(字符)') as HTMLInputElement).value).toBe('50000')
  })

  it('patches the compress threshold on blur (E178b)', async () => {
    const { requests } = renderPage()
    const threshold = await screen.findByLabelText('压缩触发阈值')
    fireEvent.change(threshold, { target: { value: '60' } })
    fireEvent.blur(threshold)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')).toEqual({ context: { compressThreshold: 60 } })
    })
    // The input follows the refetched document, a moment after the PATCH.
    await waitFor(() => {
      expect((screen.getByLabelText('压缩触发阈值') as HTMLInputElement).value).toBe('60')
    })
  })

  it('picking English switches the language through changeAppLanguage and PATCHes appearance.language (E179)', async () => {
    const { requests } = renderPage()
    const trigger = screen.getByRole('combobox', { name: '中文' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    const option = await screen.findByRole('option', { name: '🇺🇸English' })
    // A plain click selects: the option's internal pointer-type ref is still
    // 'touch' under fireEvent, so Radix takes its click-selection branch.
    fireEvent.click(option)

    await waitFor(() => {
      expect(i18next.language).toBe('en')
    })
    expect(screen.getByText('Startup and tray')).toBeTruthy()
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en')
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}').appearance).toEqual({ language: 'en' })
    })
    // The select now renders the English trigger.
    expect(screen.getByRole('combobox', { name: 'English' })).toBeTruthy()
  })
})

/*
 * U11 (specs/web/SPEC.md R86 amendment · E196): the page-tail Infinia card
 * re-homes the old F4.8 launch-behaviour and default-workspace rows — same
 * client keys, same wholesale-`client` PATCH discipline, same desktop
 * capability gate on the 更改 button. `general.sendKey` is not on this
 * card; it lives on the appearance page's 发送快捷键 row (R85 amendment).
 */
describe('GeneralPage Infinia card (U11 · R86 amendment)', () => {
  const DOC_WITH_CLIENT: SettingsDocument = {
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    // specs/projects R9 (card P1): the new settings group.
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client: { tabs: { version: 1, tabs: [], activeId: null } },
    system: { dataDir: '/data', version: '1.2.0' },
  }

  function settingsHandlerWith(record: RecordedRequest[], doc: SettingsDocument): (request: RecordedRequest) => Response {
    return (request) => {
      record.push(request)
      if (request.url.pathname === '/api/v1/settings') {
        return jsonResponse(200, doc)
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
  }

  function renderPageWith(doc: SettingsDocument, opts: Parameters<typeof createFakePlatform>[0] = {}): { requests: RecordedRequest[] } {
    const record: RecordedRequest[] = []
    const { api } = createFakeApi(settingsHandlerWith(record, doc))
    const platform = createFakePlatform(opts)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={platform}>
              <ApiProvider api={api}>
                <GeneralPage />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    return { requests: record }
  }

  it('renders the launch segment and the unset workspace path, no 更改 in a browser host', () => {
    renderPage()
    expect(screen.getByText('启动时')).toBeTruthy()
    expect(screen.getByRole('button', { name: '打开上次关闭的会话' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '显示新会话页' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText('未设置')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '更改' })).toBeNull()
  })

  it('renders a persisted launchBehavior on the segment', async () => {
    renderPageWith({ ...DOC_WITH_CLIENT, client: { 'general.launchBehavior': 'home' } })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '显示新会话页' }).getAttribute('aria-pressed')).toBe('true')
    })
    expect(screen.getByRole('button', { name: '打开上次关闭的会话' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('picking 显示新会话页 saves general.launchBehavior without clobbering sibling keys (E196)', async () => {
    const { requests } = renderPageWith(DOC_WITH_CLIENT)
    fireEvent.click(screen.getByRole('button', { name: '显示新会话页' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      const body = JSON.parse(patches[0]!.bodyText ?? '{}')
      expect(body.client['general.launchBehavior']).toBe('home')
      // Wholesale `client` merge keeps the sibling keys (S-14 R4).
      expect(body.client.tabs).toEqual({ version: 1, tabs: [], activeId: null })
    })
  })

  it('renders a persisted webhookBaseUrl into the field (W5 item 8)', async () => {
    renderPageWith({
      ...DOC_WITH_CLIENT,
      client: { webhookBaseUrl: 'https://hooks.example.com', tabs: { version: 1, tabs: [], activeId: null } },
    })
    await waitFor(() => {
      expect((screen.getByLabelText('Webhook 外网地址') as HTMLInputElement).value).toBe('https://hooks.example.com')
    })
    // The placeholder states the empty-value semantics.
    expect(screen.getByLabelText('Webhook 外网地址').getAttribute('placeholder')).toBe('留空时使用访问本应用所用的地址')
  })

  it('saves client.webhookBaseUrl on blur without clobbering sibling keys (W5 item 8)', async () => {
    const { requests } = renderPageWith(DOC_WITH_CLIENT)
    const input = screen.getByLabelText('Webhook 外网地址')
    fireEvent.change(input, { target: { value: 'https://hooks.example.com' } })
    fireEvent.blur(input)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      const body = JSON.parse(patches[0]!.bodyText ?? '{}')
      expect(body.client.webhookBaseUrl).toBe('https://hooks.example.com')
      // Wholesale `client` merge keeps the sibling keys (S-14 R4).
      expect(body.client.tabs).toEqual({ version: 1, tabs: [], activeId: null })
    })
    expect(await screen.findByText('已保存 Webhook 外网地址')).toBeTruthy()
  })

  it('desktop 更改 picks a directory, saves it and toasts (E196)', async () => {
    const record: RecordedRequest[] = []
    // A stateful fake server: PATCH merges into the served client group so
    // the invalidation refetch renders the saved directory.
    let saved: SettingsDocument['client'] = DOC_WITH_CLIENT.client
    const { api } = createFakeApi((request) => {
      record.push(request)
      if (request.url.pathname === '/api/v1/settings') {
        if (request.method === 'PATCH') {
          saved = { ...saved, ...(JSON.parse(request.bodyText ?? '{}').client as SettingsDocument['client']) }
        }
        return jsonResponse(200, { ...DOC_WITH_CLIENT, client: saved })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    const platform = createFakePlatform({ desktop: true, directory: '/Users/me/projects/infinia' })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={platform}>
              <ApiProvider api={api}>
                <GeneralPage />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: '更改' }))
    await waitFor(() => {
      expect(screen.getByText('/Users/me/projects/infinia')).toBeTruthy()
    })
    const patches = record.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
    expect(patches).toHaveLength(1)
    expect(JSON.parse(patches[0]!.bodyText ?? '{}').client['general.defaultWorkspaceDir']).toBe(
      '/Users/me/projects/infinia',
    )
    expect(screen.getByText('已保存默认工作区目录。')).toBeTruthy()
  })
})
