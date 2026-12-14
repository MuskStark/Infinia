/*
 * List-row context menu, delete, duplicate, add-another-in-preset and the
 * add-provider menu + preset picker (specs/web R53–R57, card C2). Behavioural
 * cases adapted from Cherry Studio `ProviderListItemWithContextMenu.test.tsx`,
 * `useProviderDelete.test.ts` and `customProviderCreation.test.ts` (AGPL-3.0;
 * see third_party/port-manifest.json) — the drag/state-management plumbing
 * became page-level cache + selection assertions, and the upstream editor
 * drawer's preset branch became the preset picker (E92–E99).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Provider, ProviderList } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { installMenuDomStubs } from '../../../chat/header/harness.js'
import { ApiProvider } from '../../../chat/session/api.js'
import { initI18n } from '../../../i18n/index.js'
import { createFakeApi, jsonResponse, noContentResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import { createFakePlatform } from '../../../test/fakePlatform.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { ProvidersPage } from '../ProvidersPage.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

const deepseek: Provider = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'DeepSeek',
  presetId: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  hasApiKey: true,
}

const myCloud: Provider = {
  id: 'p_2',
  providerType: 'openai-compatible',
  name: 'My Cloud',
  baseUrl: 'https://cloud.example.com/v1',
  hasApiKey: false,
}

interface WorldBehavior {
  /** Makes every POST /providers fail with this status (toast paths). */
  createStatus?: number
}

/** Page world: mutable provider list, POST assigns `p_n<n>` ids. */
function renderPage(
  providers: Provider[],
  behavior: WorldBehavior = {},
): { requests: RecordedRequest[] } {
  let list = [...providers]
  let nextId = 1
  const record: RecordedRequest[] = []
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers' && request.method === 'GET') {
      return jsonResponse(200, { items: [...list], nextCursor: null } satisfies ProviderList)
    }
    if (path === '/api/v1/providers' && request.method === 'POST') {
      if (behavior.createStatus !== undefined) {
        return jsonResponse(behavior.createStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      const created: Provider = {
        id: `p_n${nextId}`,
        providerType: body.providerType ?? 'openai-compatible',
        name: body.name ?? '',
        ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl } : {}),
        ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        hasApiKey: false,
      }
      nextId += 1
      list = [...list, created]
      return jsonResponse(201, created)
    }
    const deleteMatch = /^\/api\/v1\/providers\/([^/]+)$/.exec(path)
    if (deleteMatch !== null && request.method === 'DELETE') {
      const id = deleteMatch[1] ?? ''
      list = list.filter((item) => item.id !== id)
      return noContentResponse()
    }
    if (/^\/api\/v1\/providers\/[^/]+\/models$/.test(path)) {
      return jsonResponse(200, { items: [], nextCursor: null } satisfies ProviderList)
    }
    if (path === '/api/v1/models') {
      return jsonResponse(200, { items: [], nextCursor: null } satisfies ProviderList)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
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
  return { requests: record }
}

const row = (providerId: string): HTMLElement | null =>
  document.querySelector(`[data-part="provider-row"][data-provider-id="${providerId}"]`)

/** Instance rows first, then `preset:<id>` placeholder keys (R74). */
const rowIds = (): string[] =>
  [...document.querySelectorAll('[data-part="provider-row"]')].map((element) =>
    element.getAttribute('data-provider-id') !== null
      ? (element.getAttribute('data-provider-id') as string)
      : `preset:${element.getAttribute('data-preset-placeholder')}`,
  )

const createRequests = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/providers')

const deleteRequests = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((request) => request.method === 'DELETE' && /^\/api\/v1\/providers\/[^/]+$/.test(request.url.pathname))

async function openRowMenu(providerId: string): Promise<void> {
  const kebab = document.querySelector(
    `[data-part="provider-row-menu"][data-provider-id="${providerId}"]`,
  ) as HTMLElement | null
  expect(kebab).not.toBeNull()
  fireEvent.keyDown(kebab as HTMLElement, { key: 'Enter' })
  await screen.findByRole('menu')
}

async function openAddMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: /添加服务器/ }), { key: 'Enter' })
  await screen.findByRole('menu')
}

describe('provider row context menu (specs/web R53, card C2)', () => {
  it('a custom row offers 编辑/复制/删除 but no 再添加一个 (E92)', async () => {
    renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    expect(screen.getByRole('menuitem', { name: '编辑' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '复制' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '删除' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: '再添加一个' })).toBeNull()
  })

  it('a preset row additionally offers 再添加一个; the kebab hides until row hover/focus (E92)', async () => {
    renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_1')
    expect(screen.getByRole('menuitem', { name: '再添加一个' })).toBeTruthy()
    // The kebab sits in every row's trailing slot and fades in on row
    // hover/row focus (class-level port of upstream itemMoreActions).
    for (const element of document.querySelectorAll('[data-part="provider-row-menu"]')) {
      expect(element.className).toContain('opacity-0')
      expect(element.className).toContain('group-hover/row:opacity-100')
      expect(element.className).toContain('group-focus-within/row:opacity-100')
    }
    const dot = document.querySelector('[data-part="provider-row"][data-provider-id="p_1"] [data-part="provider-enabled-dot"]')
    expect(dot?.className).toContain('group-hover/row:opacity-0')
  })

  // 〔2026-12-05 补，卡 C6/R62〕编辑 no longer selects the row — it opens
  // the editor drawer for the existing provider (E120); the selection is
  // untouched (the drawer is modal). Full drawer flows live in
  // settings/providers/editor/entry.test.tsx.
  it('编辑 opens the editor drawer for the row without changing the selection (E120, R62)', async () => {
    renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    expect(await screen.findByRole('dialog', { name: '编辑提供商' })).toBeTruthy()
    expect(row('p_2')?.getAttribute('aria-current')).toBeNull()
    expect(row('p_1')?.getAttribute('aria-current')).toBeNull()
  })
})

describe('duplicate + delete from the row menu (specs/web R54/R55, card C2)', () => {
  it('复制 POSTs the copy body without a key, toasts the keyless note and selects the copy (E93)', async () => {
    const { requests } = renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '复制' }))
    await waitFor(() => expect(createRequests(requests)).toHaveLength(1))
    const body = JSON.parse(createRequests(requests)[0]?.bodyText ?? '')
    expect(body).toEqual({
      name: 'My Cloud (副本)',
      providerType: 'openai-compatible',
      baseUrl: 'https://cloud.example.com/v1',
      enabled: false,
    })
    expect(JSON.stringify(body)).not.toContain('apiKey')
    expect(await screen.findByText('已创建副本（未复制密钥）。')).toBeTruthy()
    await waitFor(() => expect(row('p_n1')?.getAttribute('aria-current')).toBe('page'))
    expect(screen.getByRole('button', { name: /My Cloud \(副本\)/ })).toBeTruthy()
  })

  it('a failed duplicate only toasts — no row, no selection change (R54)', async () => {
    const { requests } = renderPage([deepseek, myCloud], { createStatus: 500 })
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '复制' }))
    expect(await screen.findByText('保存失败，请重试。')).toBeTruthy()
    await waitFor(() => expect(createRequests(requests)).toHaveLength(1))
    expect(row('p_n1')).toBeNull()
    expect(row('p_2')?.getAttribute('aria-current')).toBeNull()
  })

  it('删除 asks first: cancel sends nothing, confirm deletes and selects the next row (E94)', async () => {
    const { requests } = renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    fireEvent.click(screen.getByRole('button', { name: /My Cloud/ }))
    await screen.findByLabelText('密钥')
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    expect(await screen.findByText('使用该提供商模型的会话将回退到默认模型。此操作无法撤销。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByText('使用该提供商模型的会话将回退到默认模型。此操作无法撤销。')).toBeNull())
    expect(deleteRequests(requests)).toHaveLength(0)
    expect(row('p_2')?.getAttribute('aria-current')).toBe('page')
    // Confirm → the DELETE lands and the selection moves to the row that now
    // occupies p_2's position (the last row, p_1).
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '移除' }))
    await waitFor(() => expect(deleteRequests(requests)).toHaveLength(1))
    await waitFor(() => expect(row('p_1')?.getAttribute('aria-current')).toBe('page'))
    expect(row('p_2')).toBeNull()
  })

  it('deleting the last provider leaves the catalogue placeholder rows (E95, R74 card U3)', async () => {
    const { requests } = renderPage([deepseek])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_1')
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '移除' }))
    await waitFor(() => expect(deleteRequests(requests)).toHaveLength(1))
    // R74: the list column never empties — the catalogue placeholder rows
    // remain, and the detail pane returns to the empty-selection note.
    expect(await screen.findByText('在左侧选择一个提供商')).toBeTruthy()
    await waitFor(() => expect(row('p_1')).toBeNull())
    const placeholders = document.querySelectorAll('[data-part="provider-row"][data-preset-placeholder]')
    expect(placeholders.length).toBeGreaterThan(19)
    expect(placeholders[0]?.getAttribute('data-preset-placeholder')).toBe('deepseek')
  })
})

describe('add-another-in-preset + add menu (specs/web R56/R57, card C2)', () => {
  it('再添加一个 POSTs the preset defaults, selects the new instance and the group folds open (E96)', async () => {
    const { requests } = renderPage([deepseek])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_1')
    fireEvent.click(screen.getByRole('menuitem', { name: '再添加一个' }))
    await waitFor(() => expect(createRequests(requests)).toHaveLength(1))
    expect(JSON.parse(createRequests(requests)[0]?.bodyText ?? '')).toEqual({
      // The preset's CATALOGUE name, not the (renamed) instance's.
      name: 'deepseek',
      providerType: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      presetId: 'deepseek',
      enabled: true,
    })
    await waitFor(() => expect(row('p_n1')?.getAttribute('aria-current')).toBe('page'))
    await waitFor(() =>
      expect(screen.getByTestId('provider-list-group-deepseek').getAttribute('aria-expanded')).toBe('true'),
    )
    // The deepseek placeholder is gone (an instance exists); the instance
    // rows lead and the rest of the catalogue follows them (R74).
    await waitFor(() => expect(rowIds().slice(0, 2)).toEqual(['p_1', 'p_n1']))
    expect(rowIds()).not.toContain('preset:deepseek')
  })

  it('the add menu has exactly the two entries; 自定义 keeps the existing form and POST (E97)', async () => {
    const { requests } = renderPage([deepseek])
    await openAddMenu()
    expect(screen.getAllByRole('menuitem')).toHaveLength(2)
    expect(screen.getByRole('menuitem', { name: '从预设添加' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '自定义' }))
    await screen.findByLabelText('名称')
    expect(screen.getByRole('radiogroup', { name: '提供商类型' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'Custom One' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(createRequests(requests)).toHaveLength(1))
    expect(JSON.parse(createRequests(requests)[0]?.bodyText ?? '')).toEqual({
      providerType: 'openai-compatible',
      name: 'Custom One',
    })
    await waitFor(() => expect(row('p_n1')?.getAttribute('aria-current')).toBe('page'))
  })

  it('the preset picker searches the catalogue and shows its empty state (E98)', async () => {
    renderPage([deepseek])
    await openAddMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '从预设添加' }))
    const search = await screen.findByPlaceholderText('搜索预设')
    expect(document.querySelectorAll('[data-part="preset-row"]').length).toBeGreaterThan(1)
    const deepRow = document.querySelector('[data-part="preset-row"][data-preset-id="deepseek"]')
    expect(deepRow).not.toBeNull()
    expect(deepRow?.querySelector('[data-provider-icon="deepseek"]')).not.toBeNull()
    fireEvent.change(search, { target: { value: 'deepseek' } })
    await waitFor(() => expect(document.querySelectorAll('[data-part="preset-row"]')).toHaveLength(1))
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(await screen.findByText('无匹配预设')).toBeTruthy()
  })

  it('clicking a preset that already has an instance only selects it — no POST (E99)', async () => {
    const { requests } = renderPage([deepseek])
    await openAddMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '从预设添加' }))
    const deepRow = (await waitFor(() => {
      const element = document.querySelector('[data-part="preset-row"][data-preset-id="deepseek"]') as HTMLElement | null
      expect(element).not.toBeNull()
      return element as HTMLElement
    })) as HTMLElement
    // The 已添加 marker tells the user the click selects instead of creating.
    expect(deepRow.querySelector('[data-part="preset-exists"]')).not.toBeNull()
    fireEvent.click(deepRow)
    await waitFor(() => expect(row('p_1')?.getAttribute('aria-current')).toBe('page'))
    await waitFor(() => expect(screen.queryByPlaceholderText('搜索预设')).toBeNull())
    expect(createRequests(requests)).toHaveLength(0)
  })
})
