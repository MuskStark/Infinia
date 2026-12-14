/*
 * Providers settings page (specs/web/SPEC.md R13 card W2, R15–R20 card W4,
 * R63–R65 card C7): the 模型提供商 section's real page renders the provider
 * list, the provider detail and the synced model list. Card C7 replaced the
 * old 模型高级设置 collapsible (W2/W4's E17/E18/E19/E26 UI) with the ported
 * grouped model list: the enable switches now carry the complete-map PATCH
 * contract (E17 → the models/ suites + the rewrite below), the override
 * field editing re-homes in the C8 edit drawer (E18/E19/E26 became unit
 * tests of the complete-map helpers in models/derived.test.ts), and the
 * （默认） suffix lives on the model rows (E57 → E129 shape, 上下文 Nk).
 * W4 adds the connection test (E20/E21), the inline sync failure (E22), the
 * key replacement (E23), the base-fields PATCH scoping (E24, reshaped by
 * card C3 into the header's inline {name} commit, R50/E85) and the
 * confirmed provider removal (E25, now through the header's 「…」 menu,
 * R50/E91).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { ModelList, Provider, ProviderList, TestResult } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, noContentResponse, type RecordedRequest } from '../../test/chatHarness.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { ProvidersPage } from './ProvidersPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

/** Fresh provider per test — the fake world mutates it on PATCH. */
const initialProvider = (overrides: Provider['models']): Provider => ({
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com/v1',
  hasApiKey: true,
  models: overrides,
  effectiveModels: {
    'm-a': { contextWindow: 8192, maxOutput: 4096, reasoning: false },
    'm-b': { contextWindow: 128000, maxOutput: 16384, reasoning: true },
  },
})

let stored: Provider = initialProvider({})
let deleted = false
let synced = false

const MODELS: ModelList = {
  items: [
    { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096 },
    { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384 },
  ],
  nextCursor: null,
}

/** Configurable answers for the W4 routes a test wants to steer. */
interface FakeBehavior {
  testResult?: TestResult
  syncError?: { code: string; message: string }
  /** Overrides the synced model list both GET and sync answer with. */
  models?: ModelList
}

/** Stateful fake: the provider PATCH applies every carried field wholesale. */
function renderPage(
  overrides: Provider['models'] = { 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true } },
  behavior: FakeBehavior = {},
): {
  requests: RecordedRequest[]
  queryClient: QueryClient
} {
  stored = initialProvider(overrides)
  deleted = false
  const record: RecordedRequest[] = []
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers' && request.method === 'GET') {
      return jsonResponse(200, { items: deleted ? [] : [stored], nextCursor: null } satisfies ProviderList)
    }
    if (path === '/api/v1/providers/p_1' && request.method === 'PATCH') {
      const body = JSON.parse(request.bodyText ?? '{}') as {
        models?: Provider['models']
        name?: string
        baseUrl?: string
        apiKey?: string
      }
      if (body.models !== undefined) stored = { ...stored, models: body.models }
      if (body.name !== undefined) stored = { ...stored, name: body.name }
      if (body.baseUrl !== undefined) stored = { ...stored, baseUrl: body.baseUrl }
      if (body.apiKey !== undefined) stored = { ...stored, hasApiKey: true }
      return jsonResponse(200, stored)
    }
    if (path === '/api/v1/providers/p_1' && request.method === 'DELETE') {
      deleted = true
      return noContentResponse()
    }
    if (path === '/api/v1/providers/p_1/test' && request.method === 'POST') {
      return jsonResponse(200, behavior.testResult ?? { ok: true, latencyMs: 42 } satisfies TestResult)
    }
    if (path === '/api/v1/providers/p_1/models/sync' && request.method === 'POST') {
      if (behavior.syncError !== undefined) {
        return jsonResponse(502, { error: behavior.syncError })
      }
      synced = true
      return jsonResponse(200, behavior.models ?? MODELS)
    }
    // R66: the 同步模型 button opens the preview drawer, which calls the
    // preview route first; a configured sync failure fails it the same way.
    if (path === '/api/v1/providers/p_1/models/sync/preview' && request.method === 'POST') {
      if (behavior.syncError !== undefined) {
        return jsonResponse(502, { error: behavior.syncError })
      }
      return jsonResponse(200, { added: [], missing: [], unchanged: [] })
    }
    if (path === '/api/v1/providers/p_1/models') return jsonResponse(200, behavior.models ?? MODELS)
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const queryClient = new QueryClient()
  render(
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <ProvidersPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record, queryClient }
}

/** Opens the page on p_1 with the model list rendered. */
async function openDetailModels(overrides: Provider['models'] = {}): Promise<RecordedRequest[]> {
  const { requests } = renderPage(overrides)
  fireEvent.click(await screen.findByRole('button', { name: /DeepSeek/ }))
  // The synced list arrives with its own query; wait for its rows.
  await screen.findByText('Model A')
  return requests
}

const providerPatches = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')

describe('ProvidersPage (specs/web R13/R63–R65)', () => {
  it('renders the provider list, the selected provider detail and the synced model list', async () => {
    renderPage()
    expect(await screen.findByText('DeepSeek')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }))
    // R76: the header is a static heading, not an input.
    expect(await screen.findByRole('heading', { name: 'DeepSeek' })).toBeTruthy()
    expect(screen.getByText('模型')).toBeTruthy()
    // The synced list arrives with its own query.
    expect(await screen.findByText('Model A')).toBeTruthy()
    expect(screen.getByText('Model B')).toBeTruthy()
    expect(screen.getByRole('button', { name: '同步模型' })).toBeTruthy()
  })

  it('toggling one model’s switch PATCHes the COMPLETE models map, unchanged entries included (E127, ex-E17)', async () => {
    const requests = await openDetailModels({ 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true } })
    fireEvent.click(screen.getByRole('switch', { name: '启用 m-b' }))
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    // Map contents compared as data — the PATCH body's key order is not a
    // contract; the COMPLETE map with unchanged entries is.
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true, enabled: false } },
    })
  })
})

/** Opens the page on p_1's detail pane (the W4 controls live there). */
async function openDetail(behavior: FakeBehavior = {}, overrides: Provider['models'] = {}): Promise<RecordedRequest[]> {
  const { requests } = renderPage(overrides, behavior)
  fireEvent.click(await screen.findByRole('button', { name: /DeepSeek/ }))
  // R76: the header has no name input — the key field marks the pane ready.
  await screen.findByLabelText('密钥')
  return requests
}

/** Opens one row's 「…」 menu (R53; the header menu moved here in R76). */
async function openRowMenu(providerId: string): Promise<void> {
  const kebab = document.querySelector(
    `[data-part="provider-row-menu"][data-provider-id="${providerId}"]`,
  ) as HTMLElement | null
  expect(kebab).not.toBeNull()
  fireEvent.keyDown(kebab as HTMLElement, { key: 'Enter' })
  await screen.findByRole('menu')
}

const testRequests = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((r) => r.method === 'POST' && r.url.pathname === '/api/v1/providers/p_1/test')

const deleteRequests = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((r) => r.method === 'DELETE' && r.url.pathname === '/api/v1/providers/p_1')

describe('ProvidersPage W4 (specs/web R15–R20)', () => {
  it('testing the connection shows the success heading with latency and model count (E20)', async () => {
    const requests = await openDetail()
    // R77: the probe entry reads 检测 and lives in the key row.
    fireEvent.click(screen.getByRole('button', { name: '检测' }))
    expect(await screen.findByText('连接成功')).toBeTruthy()
    expect(screen.getByText('延迟 42 毫秒 · 找到 2 个模型')).toBeTruthy()
    expect(testRequests(requests)).toHaveLength(1)
  })

  it('a failed test shows the localized heading with the raw server message (E21)', async () => {
    await openDetail({
      testResult: { ok: false, error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'upstream said no' } },
    })
    // R77: the probe entry reads 检测 and lives in the key row.
    fireEvent.click(screen.getByRole('button', { name: '检测' }))
    expect(await screen.findByText('连接失败')).toBeTruthy()
    expect(screen.getByText('upstream said no')).toBeTruthy()
    expect(screen.queryByText('连接成功')).toBeNull()
  })

  it('a failed sync renders the inline failure line and keeps the stored list (E22; 〔2026-12-05 补，R66 卡 C9〕失败行随预览抽屉内联，直发 sync 改为预览调用)', async () => {
    const requests = await openDetail({ syncError: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'gateway unreachable' } })
    await screen.findByText('Model A')
    fireEvent.click(screen.getByRole('button', { name: '同步模型' }))
    expect(await screen.findByText('模型列表加载失败：gateway unreachable')).toBeTruthy()
    // The stored list stays rendered and the drawer offers the retry.
    expect(screen.getByText('Model A')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
    // R66: the button opened the drawer (preview call) — no direct sync POST.
    expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/providers/p_1/models/sync')).toBe(false)
    expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/providers/p_1/models/sync/preview')).toBe(true)
  })

  it('replacing the key PATCHes exactly {apiKey}, stays masked until revealed and never shows the stored key (E23)', async () => {
    const requests = await openDetail()
    const key = screen.getByLabelText('密钥') as HTMLInputElement
    expect(key.type).toBe('password')
    fireEvent.change(key, { target: { value: 'sk-new' } })
    fireEvent.click(screen.getByRole('button', { name: '显示密钥' }))
    expect((screen.getByLabelText('密钥') as HTMLInputElement).type).toBe('text')
    fireEvent.click(screen.getByRole('button', { name: '隐藏密钥' }))
    expect((screen.getByLabelText('密钥') as HTMLInputElement).type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: '更换' }))
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')).toBe(true),
    )
    const patch = requests.find((r) => r.method === 'PATCH')
    expect(JSON.parse(patch?.bodyText ?? '')).toEqual({ apiKey: 'sk-new' })
    expect(document.body.textContent).not.toContain('sk-super-secret-1234')
    expect((screen.getByLabelText('密钥') as HTMLInputElement).value).toBe('')
  })

  it('renaming goes through the editor drawer and PATCHes only {name} — the key draft never rides along (E24/E85, R62/R76)', async () => {
    const requests = await openDetail()
    // R76: the header renders the static name; no rename input exists.
    expect(screen.queryByLabelText('名称')).toBeNull()
    // A draft key sits in the masked field; only 「更换」 may send it.
    fireEvent.change(screen.getByLabelText('密钥'), { target: { value: 'sk-typed' } })
    // The rename lives in the row menu's 编辑 drawer (R62).
    await openRowMenu('p_1')
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    const drawer = await screen.findByRole('dialog', { name: '编辑提供商' })
    fireEvent.change(within(drawer).getByLabelText('名称'), { target: { value: 'DeepSeek X' } })
    fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')).toBe(true),
    )
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(1)
    const patch = requests.find((r) => r.method === 'PATCH')
    expect(JSON.parse(patch?.bodyText ?? '')).toEqual({ name: 'DeepSeek X' })
  })

  it('removing the provider asks via the row menu with the fallback note, delete only on confirm, back to the empty selection (E25/E91, R76)', async () => {
    const requests = await openDetail()
    // R76: the header menu is gone — removal lives in the row's「…」menu.
    expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull()
    await openRowMenu('p_1')
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    expect(await screen.findByText('使用该提供商模型的会话将回退到默认模型。此操作无法撤销。')).toBeTruthy()
    // Cancel → no DELETE, provider stays.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByText('使用该提供商模型的会话将回退到默认模型。此操作无法撤销。')).toBeNull())
    expect(deleteRequests(requests)).toHaveLength(0)
    // Confirm → DELETE, the list loses p_1 and the detail returns to the empty state.
    await openRowMenu('p_1')
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '移除' }))
    await waitFor(() => expect(deleteRequests(requests)).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('button', { name: /DeepSeek/ })).toBeNull())
    expect(await screen.findByText('在左侧选择一个提供商')).toBeTruthy()
  })

  it('reset-to-inherit and the override-field editor moved to the C8 edit drawer (ex-E26/E18/E19)', async () => {
    // The R14/R20 collapsible is gone (R65): no 模型高级设置 toggle renders,
    // and the enable switches carry the complete-map PATCH contract instead
    // (models/derived.test.ts + the E127 rewrite above).
    const requests = await openDetail({}, { 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true } })
    await screen.findByText('Model A')
    expect(screen.queryByRole('button', { name: '模型高级设置' })).toBeNull()
    expect(providerPatches(requests)).toHaveLength(0)
  })
})

describe('ProvidersPage polish (specs/web R34–R38)', () => {
  it('renders no in-page 模型提供商 heading — the nav says where you are (ex-E58/R38; R87 card U5)', () => {
    renderPage()
    expect(screen.queryByRole('heading', { name: '模型提供商' })).toBeNull()
    expect(document.querySelector('[data-part="settings-section-title"]')).toBeNull()
  })

  it('keeps the key row commit-free without a draft; the eye renders disabled (E54/R34, R77 card U3)', async () => {
    await openDetail()
    const key = screen.getByLabelText('密钥') as HTMLInputElement
    expect(key.placeholder).toBe('已保存（输入可更换）')
    // R77: the eye is always rendered but disabled while there is no draft.
    expect((screen.getByRole('button', { name: '显示密钥' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: '更换' })).toBeNull()
  })

  it('eye + 更换 appear only with a draft; Enter submits; success toasts 密钥已更新 and clears (E55/R34)', async () => {
    const requests = await openDetail()
    const key = screen.getByLabelText('密钥') as HTMLInputElement
    fireEvent.change(key, { target: { value: 'sk-new' } })
    expect(screen.getByRole('button', { name: '显示密钥' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '更换' })).toBeTruthy()
    fireEvent.keyDown(key, { key: 'Enter' })
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')).toBe(true),
    )
    const patch = requests.find((r) => r.method === 'PATCH')
    expect(JSON.parse(patch?.bodyText ?? '')).toEqual({ apiKey: 'sk-new' })
    expect(await screen.findByText('密钥已更新')).toBeTruthy()
    await waitFor(() => expect((screen.getByLabelText('密钥') as HTMLInputElement).value).toBe(''))
    expect(screen.queryByRole('button', { name: '更换' })).toBeNull()
    // R77: the eye persists (disabled again with the draft gone).
    expect((screen.getByRole('button', { name: '显示密钥' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('groups header, key row (with the 检测 entry), api host field and the 模型 section in order (E56, R76–R78 card U3)', async () => {
    await openDetail()
    const detail = document.querySelector('[data-part="provider-detail"]') as HTMLElement
    const header = detail.querySelector('[data-part="provider-header"]') as Element
    const keyField = detail.querySelector('[data-part="provider-key-field"]') as Element
    const host = detail.querySelector('[data-part="provider-api-host"]') as Element
    const modelsHeading = detail.querySelector('[data-part="models-heading"]') as Element
    // Document order: header → key row → API host field → 模型 section.
    // (The R78 revision removed the divider and the separate actions row.)
    expect(header.compareDocumentPosition(keyField) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(keyField.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(host.compareDocumentPosition(modelsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.querySelector('[data-part="provider-divider"]')).toBeNull()
    expect(document.querySelector('[data-part="provider-actions"]')).toBeNull()
    // The 检测 probe sits inside the key field; 同步模型 in the section row.
    expect(keyField.querySelector('[data-part="provider-test"]')).toBeTruthy()
    expect(screen.getByRole('button', { name: '同步模型' })).toBeTruthy()
  })

  it('marks catalog-default context windows with the muted （默认） suffix on the model rows (E57/R36, E129 shape)', async () => {
    const flagged: ModelList = {
      items: [
        { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 32768, maxOutput: 4096, contextWindowIsDefault: true },
        { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384 },
      ],
      nextCursor: null,
    }
    await openDetail({ models: flagged })
    await screen.findByText('Model A')
    const rowA = document.querySelector('[data-part="provider-model"][data-model="m-a"]') as HTMLElement
    const rowB = document.querySelector('[data-part="provider-model"][data-model="m-b"]') as HTMLElement
    expect(rowA.textContent).toContain('上下文 33k')
    expect(rowA.querySelector('[data-part="model-context-default"]')?.textContent).toBe('（默认）')
    expect(rowB.textContent).toContain('上下文 128k')
    expect(rowB.querySelector('[data-part="model-context-default"]')).toBeNull()
    // The overrides-hint line of R36 went with the collapsible (R65).
    expect(screen.queryByTestId('overrides-hint')).toBeNull()
  })

  it('styles the selected master-list row with aria-current, highlight and focus ring classes (E59/R37)', async () => {
    renderPage()
    const row = await screen.findByRole('button', { name: /DeepSeek/ })
    fireEvent.click(row)
    await waitFor(() => expect(row.getAttribute('aria-current')).toBe('page'))
    // R75: the selected row wears the muted grey pill.
    expect(row.className).toContain('bg-[color:var(--bg-muted)]')
    expect(row.className).toContain('hover:bg-[color:var(--bg-muted)]')
    expect(row.className).toContain('focus-visible:shadow-[var(--focus)]')
  })
})
