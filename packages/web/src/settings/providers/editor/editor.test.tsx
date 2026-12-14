/*
 * Provider editor drawer (specs/web R61, card C6): drawer-level tests for
 * the trimmed port of Cherry Studio `ProviderEditorDrawer.tsx` (AGPL-3.0;
 * see third_party/port-manifest.json) — titles per mode, the preset picker
 * prefill (E114), the link-to-preset hint and host-untouched rule (E118),
 * the reset-to-preset draft affordance (E122), the read-only edit-mode type
 * tiles (E121), the inline validation errors (E116) and the disabled-save
 * gating. Logo upload, billing and the multi-endpoint branches do not exist
 * here; a tiny fixture owns the hook and exposes the three start entries.
 */
import { ToastHost } from '@infinia/v2-ui'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import { ProviderEditorDrawer } from './drawer.js'
import { useProviderEditor, type ProviderEditor } from './use-editor.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

afterAll(() => {
  vi.restoreAllMocks()
})

const linked: Provider = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'DeepSeek',
  presetId: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  hasApiKey: true,
}

const custom: Provider = {
  id: 'p_2',
  providerType: 'anthropic',
  name: 'My Cloud',
  baseUrl: 'https://cloud.example.com/v1',
  presetId: null,
  hasApiKey: false,
}

interface WorldBehavior {
  createStatus?: number
  patchStatus?: number
}

function makeApi(behavior: WorldBehavior = {}): { api: Api; requests: RecordedRequest[] } {
  const record: RecordedRequest[] = []
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers' && request.method === 'POST') {
      if (behavior.createStatus !== undefined) {
        return jsonResponse(behavior.createStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      return jsonResponse(201, {
        id: 'p_new',
        providerType: body.providerType ?? 'openai-compatible',
        name: body.name ?? '',
        ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl } : {}),
        ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
        hasApiKey: false,
      } satisfies Provider)
    }
    const patchMatch = /^\/api\/v1\/providers\/([^/]+)$/.exec(path)
    if (patchMatch !== null && request.method === 'PATCH') {
      if (behavior.patchStatus !== undefined) {
        return jsonResponse(behavior.patchStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      return jsonResponse(200, { ...linked, ...(JSON.parse(request.bodyText ?? '{}') as Partial<Provider>) })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  return { api, requests: record }
}

/** The live controller of the mounted fixture — tests drive it directly. */
let latestEditor: ProviderEditor | null = null

function EditorFixture({
  api,
  source,
  editTarget,
  onCreated = (): void => {},
  onSaved = (): void => {},
}: {
  api: Api | null
  source?: Provider
  editTarget?: Provider
  onCreated?(provider: Provider): void
  onSaved?(provider: Provider): void
}): ReactNode {
  const editor = useProviderEditor({ api, onCreated, onSaved })
  latestEditor = editor
  return (
    <div>
      <button type="button" data-part="start-create" onClick={() => editor.startCreate()}>
        create
      </button>
      {source !== undefined ? (
        <button type="button" data-part="start-copy" onClick={() => editor.startCopy(source)}>
          copy
        </button>
      ) : null}
      {editTarget !== undefined ? (
        <button type="button" data-part="start-edit" onClick={() => editor.startEdit(editTarget)}>
          edit
        </button>
      ) : null}
      <ProviderEditorDrawer editor={editor} api={api} />
    </div>
  )
}

function mount(ui: ReactNode): void {
  render(<QueryClientProvider client={new QueryClient()}>
    <ToastHost labels={{ close: '关闭' }}>{ui}</ToastHost>
  </QueryClientProvider>)
}

const createBodies = (requests: RecordedRequest[]): unknown[] =>
  requests
    .filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/providers')
    .map((request) => JSON.parse(request.bodyText ?? '{}'))

const patchBodies = (requests: RecordedRequest[]): unknown[] =>
  requests
    .filter((request) => request.method === 'PATCH' && /^\/api\/v1\/providers\/[^/]+$/.test(request.url.pathname))
    .map((request) => JSON.parse(request.bodyText ?? '{}'))

/** Opens the preset panel and picks one row (search included). */
function choosePresetRow(dialog: HTMLElement, search: string, presetId: string): void {
  fireEvent.click(within(dialog).getByRole('button', { name: '预设' }))
  const panel = document.querySelector('[data-part="provider-editor-preset-panel"]')
  if (panel === null) throw new Error('the preset panel did not open')
  fireEvent.change(within(panel as HTMLElement).getByPlaceholderText('搜索预设'), { target: { value: search } })
  const row = (panel as HTMLElement).querySelector(`[data-part="provider-editor-preset-option"][data-preset-id="${presetId}"]`)
  if (row === null) throw new Error(`no preset row for ${presetId}`)
  fireEvent.click(row)
}

/**
 * vaul injects its slide keyframes at import time; jsdom never fires
 * animationend on the closing drawer (same workaround as headers.test).
 */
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

describe('ProviderEditorDrawer (specs/web R61, card C6)', () => {
  it('create mode renders the title, the preset picker, the enabled type tiles and the host field; 保存 starts disabled', async () => {
    mount(<EditorFixture api={makeApi().api} />)
    fireEvent.click(screen.getByRole('button', { name: 'create' }))
    const dialog = await screen.findByRole('dialog', { name: '自定义提供商' })
    expect(within(dialog).getByLabelText('名称')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '预设' })).toBeTruthy()
    const group = within(dialog).getByRole('radiogroup', { name: '提供商类型' })
    expect((within(group).getByRole('radio', { name: 'OpenAI 兼容' }) as HTMLInputElement).checked).toBe(true)
    for (const radio of within(group).getAllByRole('radio')) {
      expect((radio as HTMLInputElement).disabled).toBe(false)
    }
    expect(within(dialog).getByLabelText('API 地址')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('choosing a preset prefills the type tile and the host draft and saves with presetId (E114)', async () => {
    const { api, requests } = makeApi()
    mount(<EditorFixture api={api} />)
    fireEvent.click(screen.getByRole('button', { name: 'create' }))
    const dialog = await screen.findByRole('dialog', { name: '自定义提供商' })
    choosePresetRow(dialog, 'deepseek', 'deepseek')
    expect((within(dialog).getByLabelText('API 地址') as HTMLInputElement).value).toBe('https://api.deepseek.com')
    const group = within(dialog).getByRole('radiogroup', { name: '提供商类型' })
    expect((within(group).getByRole('radio', { name: 'OpenAI 兼容' }) as HTMLInputElement).checked).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: 'DS' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(createBodies(requests)).toEqual([
      { providerType: 'openai-compatible', name: 'DS', baseUrl: 'https://api.deepseek.com', presetId: 'deepseek' },
    ]))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '自定义提供商' })).toBeNull())
  })

  it('edit mode disables the type tiles with the fixed-type note, shows the link hint and keeps 保存 disabled (E121/E118 given)', async () => {
    mount(<EditorFixture api={makeApi().api} editTarget={custom} />)
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    const group = within(dialog).getByRole('radiogroup', { name: '提供商类型' })
    expect((within(group).getByRole('radio', { name: 'Anthropic' }) as HTMLInputElement).checked).toBe(true)
    for (const radio of within(group).getAllByRole('radio')) {
      expect((radio as HTMLInputElement).disabled).toBe(true)
    }
    expect(within(dialog).getByText('提供商类型创建后不可更改。')).toBeTruthy()
    expect(within(dialog).getByText('关联到预设可获得图标与默认地址。')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a preset-linked edit target shows no link hint (E118 given variant)', async () => {
    mount(<EditorFixture api={makeApi().api} editTarget={linked} />)
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    expect(within(dialog).getByRole('button', { name: '预设' }).textContent).toContain('deepseek')
    expect(within(dialog).queryByText('关联到预设可获得图标与默认地址。')).toBeNull()
  })

  it('linking a preset in edit mode leaves the host draft and PATCHes only {presetId} (E118)', async () => {
    const { api, requests } = makeApi()
    mount(<EditorFixture api={api} editTarget={custom} />)
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    choosePresetRow(dialog, 'deepseek', 'deepseek')
    expect((within(dialog).getByLabelText('API 地址') as HTMLInputElement).value).toBe('https://cloud.example.com/v1')
    expect(within(dialog).queryByText('关联到预设可获得图标与默认地址。')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patchBodies(requests)).toEqual([{ presetId: 'deepseek' }]))
  })

  it('恢复预置默认 writes the catalogue default into the draft; saving carries it (E122)', async () => {
    const { api, requests } = makeApi()
    mount(<EditorFixture api={api} editTarget={custom} />)
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    choosePresetRow(dialog, 'deepseek', 'deepseek')
    const reset = within(dialog).getByRole('button', { name: '重置为预设地址' })
    fireEvent.click(reset)
    expect((within(dialog).getByLabelText('API 地址') as HTMLInputElement).value).toBe('https://api.deepseek.com')
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(patchBodies(requests)).toEqual([{ presetId: 'deepseek', baseUrl: 'https://api.deepseek.com' }]),
    )
  })

  it('validation shows inline errors and blocks 保存 until fixed (E116)', async () => {
    const { api, requests } = makeApi()
    mount(<EditorFixture api={api} />)
    fireEvent.click(screen.getByRole('button', { name: 'create' }))
    const dialog = await screen.findByRole('dialog', { name: '自定义提供商' })
    const name = within(dialog).getByLabelText('名称') as HTMLInputElement
    fireEvent.blur(name)
    expect(within(dialog).getByText('名称不能为空。')).toBeTruthy()
    const host = within(dialog).getByLabelText('API 地址') as HTMLInputElement
    fireEvent.change(host, { target: { value: 'ftp://x' } })
    fireEvent.blur(host)
    expect(within(dialog).getByText('地址必须以 http(s):// 开头')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(name, { target: { value: 'Ok' } })
    fireEvent.change(host, { target: { value: 'https://ok.example.com' } })
    expect(within(dialog).queryByText('名称不能为空。')).toBeNull()
    expect(within(dialog).queryByText('地址必须以 http(s):// 开头')).toBeNull()
    expect((within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    expect(requests).toHaveLength(0)
  })

  it('copy mode renders its own title with the (副本) prefill (E117 given)', async () => {
    mount(<EditorFixture api={makeApi().api} source={custom} />)
    fireEvent.click(screen.getByRole('button', { name: 'copy' }))
    const dialog = await screen.findByRole('dialog', { name: '复制提供商' })
    expect((within(dialog).getByLabelText('名称') as HTMLInputElement).value).toBe('My Cloud (副本)')
  })

  it('取消 closes the drawer without any request, dropping the draft', async () => {
    const { api, requests } = makeApi()
    mount(<EditorFixture api={api} />)
    fireEvent.click(screen.getByRole('button', { name: 'create' }))
    const dialog = await screen.findByRole('dialog', { name: '自定义提供商' })
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: 'Draft' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '自定义提供商' })).toBeNull())
    expect(requests).toHaveLength(0)
    expect(latestEditor?.open).toBe(false)
  })

  it('a failed save keeps the drawer open with the draft and toasts the failure (E119)', async () => {
    const { api, requests } = makeApi({ patchStatus: 500 })
    mount(<EditorFixture api={api} editTarget={linked} />)
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提供商' })
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: 'X' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await screen.findByText('保存失败，请重试。')).toBeTruthy()
    expect(patchBodies(requests)).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: '编辑提供商' })).toBeTruthy()
    expect((within(dialog).getByLabelText('名称') as HTMLInputElement).value).toBe('X')
  })
})
