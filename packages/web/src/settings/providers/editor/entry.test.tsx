/*
 * Editor entry points on the providers page (specs/web R62, card C6): the
 * 添加提供商 menu's 自定义 opens the editor drawer in create mode (replacing
 * the deleted inline form), and the row menu's 编辑 opens it in edit mode
 * prefilled for the EXISTING provider without changing the row selection
 * (E120/E115/E118 page flows).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Provider, ProviderList } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { installMenuDomStubs } from '../../../chat/header/harness.js'
import { ApiProvider } from '../../../chat/session/api.js'
import { initI18n } from '../../../i18n/index.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../test/chatHarness.js'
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
  providerType: 'anthropic',
  name: 'My Cloud',
  baseUrl: 'https://cloud.example.com/v1',
  presetId: null,
  hasApiKey: false,
}

/** Page world: mutable provider list; POST assigns p_n<n> ids; PATCH mutates. */
function renderPage(providers: Provider[]): { requests: RecordedRequest[] } {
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
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      const created: Provider = {
        id: `p_n${nextId}`,
        providerType: body.providerType ?? 'openai-compatible',
        name: body.name ?? '',
        ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl } : {}),
        ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
        hasApiKey: false,
      }
      nextId += 1
      list = [...list, created]
      return jsonResponse(201, created)
    }
    const patchMatch = /^\/api\/v1\/providers\/([^/]+)$/.exec(path)
    if (patchMatch !== null && request.method === 'PATCH') {
      const id = patchMatch[1] ?? ''
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      list = list.map((item) => (item.id === id ? ({ ...item, ...body } as Provider) : item))
      const saved = list.find((item) => item.id === id)
      return jsonResponse(200, saved ?? body)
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

const postBodies = (requests: RecordedRequest[]): unknown[] =>
  requests
    .filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/providers')
    .map((request) => JSON.parse(request.bodyText ?? '{}'))

const patchBodies = (requests: RecordedRequest[], id: string): unknown[] =>
  requests
    .filter((request) => request.method === 'PATCH' && request.url.pathname === `/api/v1/providers/${id}`)
    .map((request) => JSON.parse(request.bodyText ?? '{}'))

async function openAddMenu(): Promise<void> {
  // R75 (card U3): the add button now reads 添加服务器.
  fireEvent.keyDown(screen.getByRole('button', { name: /添加服务器/ }), { key: 'Enter' })
  await screen.findByRole('menu')
}

async function openRowMenu(providerId: string): Promise<void> {
  const kebab = document.querySelector(
    `[data-part="provider-row-menu"][data-provider-id="${providerId}"]`,
  ) as HTMLElement | null
  expect(kebab).not.toBeNull()
  fireEvent.keyDown(kebab as HTMLElement, { key: 'Enter' })
  await screen.findByRole('menu')
}

/** vaul's close animation never ends in jsdom — dispatch the exit event. */
function settleDrawerClose(): void {
  const dialog = document.querySelector('[data-part="provider-editor-drawer"]')
  if (dialog === null) return
  const computed = window.getComputedStyle(dialog).animationName
  for (const animationName of new Set([computed, 'slideFromRight', 'slideToRight'])) {
    if (animationName === '' || animationName === 'none') continue
    const event = new Event('animationend')
    Object.defineProperty(event, 'animationName', { value: animationName })
    dialog.dispatchEvent(event)
  }
}

describe('providers page editor entry points (specs/web R62, card C6)', () => {
  it('自定义 opens the editor drawer in create mode and POSTs the trimmed custom body (E113)', async () => {
    const { requests } = renderPage([deepseek])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openAddMenu()
    expect(screen.getAllByRole('menuitem')).toHaveLength(2)
    fireEvent.click(screen.getByRole('menuitem', { name: '自定义' }))
    const dialog = await screen.findByRole('dialog', { name: '自定义提供商' })
    expect(within(dialog).getByLabelText('名称')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: 'Custom One' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(postBodies(requests)).toEqual([{ providerType: 'openai-compatible', name: 'Custom One' }]))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '自定义提供商' })).toBeNull())
    await waitFor(() => expect(row('p_n1')?.getAttribute('aria-current')).toBe('page'))
  })

  it('row 编辑 opens the drawer prefilled for the existing provider without touching the selection (E120)', async () => {
    const { requests } = renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    expect((within(dialog).getByLabelText('名称') as HTMLInputElement).value).toBe('My Cloud')
    expect((within(dialog).getByLabelText('API 地址') as HTMLInputElement).value).toBe('https://cloud.example.com/v1')
    // The drawer is modal: the row selection stays as it was (nothing selected).
    expect(row('p_2')?.getAttribute('aria-current')).toBeNull()
    expect(postBodies(requests)).toEqual([])
    expect(patchBodies(requests, 'p_2')).toEqual([])
  })

  it('editing the name through the drawer PATCHes only {name} and the list row follows (E115)', async () => {
    const { requests } = renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: 'My Cloud X' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patchBodies(requests, 'p_2')).toEqual([{ name: 'My Cloud X' }]))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑提供商' })).toBeNull())
    // The cache write comes back through onSaved — the row shows the new name.
    expect(await screen.findByRole('button', { name: /My Cloud X/ })).toBeTruthy()
    // The untouched fields never enter the PATCH.
    expect(patchBodies(requests, 'p_2')).toHaveLength(1)
  })

  it('linking a preset from the row 编辑 PATCHes only {presetId} (E118 through the page)', async () => {
    const { requests } = renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    expect(within(dialog).getByText('关联到预设可获得图标与默认地址。')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '预设' }))
    const panel = document.querySelector('[data-part="provider-editor-preset-panel"]')
    if (panel === null) throw new Error('the preset panel did not open')
    fireEvent.change(within(panel as HTMLElement).getByPlaceholderText('搜索预设'), { target: { value: 'deepseek' } })
    const option = (panel as HTMLElement).querySelector(
      '[data-part="provider-editor-preset-option"][data-preset-id="deepseek"]',
    )
    if (option === null) throw new Error('no deepseek preset row')
    fireEvent.click(option)
    expect((within(dialog).getByLabelText('API 地址') as HTMLInputElement).value).toBe('https://cloud.example.com/v1')
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patchBodies(requests, 'p_2')).toEqual([{ presetId: 'deepseek' }]))
  })

  it('取消 on the row-opened drawer sends nothing (E115 gate)', async () => {
    const { requests } = renderPage([deepseek, myCloud])
    await screen.findByRole('button', { name: /DeepSeek/ })
    await openRowMenu('p_2')
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    expect((within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑提供商' })).toBeNull())
    expect(postBodies(requests)).toEqual([])
    expect(patchBodies(requests, 'p_2')).toEqual([])
  })
})
