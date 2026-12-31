// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: rewritten for the wholesale-replace models PATCH against the real detail pane (recording fake Api, zh copy) — drawer open/prefill, exactly-one-entry replacement, inherit/empty fields absent, effective helper texts, invalid drafts disabling the save, the reset entry deletion and the R68 add-mode candidate/validation cases; the upstream pricing autosave machinery has no counterpart here (the R169 ④ 价格区 tests live in drawer-pricing.test.tsx).
/*
 * The per-model edit/add drawer through the real detail pane (specs/web
 * R67/R68, card C8): tests adapted from the shape subset of Cherry Studio
 * ModelDrawer/__tests__/EditModelDrawer.test.tsx (AGPL-3.0) rewritten for the
 * wholesale-replace `models` PATCH — the 编辑 seam opens the drawer (C7's
 * placeholder fulfilled), saving replaces exactly one entry of the COMPLETE
 * map, inherit/empty fields stay absent, 恢复默认 deletes the entry, and the
 * R68 add mode only accepts synced ids without an override.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'
import type { ModelList, ModelOverride, Model, Provider } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../../chat/session/api.js'
import { createFakeApi, jsonResponse, noContentResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import { createFakePlatform } from '../../../test/fakePlatform.js'
import { initI18n } from '../../../i18n/index.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { ProviderDetail } from '../ProviderDetail.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const model = (id: string, overrides: Partial<Model> = {}): Model => ({
  id,
  providerId: 'p_1',
  label: id.toUpperCase(),
  contextWindow: 8192,
  maxOutput: 4096,
  kind: 'chat',
  enabled: true,
  ...overrides,
})

const MODELS: ModelList = {
  items: [model('m-a'), model('m-b', { contextWindow: 128000, maxOutput: 16384 }), model('m-c')],
  nextCursor: null,
}

interface WorldBehavior {
  patchStatus?: number
  /** Replaces the synced list the pane fetches (the empty-list cases). */
  models?: ModelList
  /** R70: the status the add-model POST answers with (default 201). */
  addStatus?: number
  /** R70: the status the remove-model DELETE answers with (default 204). */
  removeStatus?: number
}

interface World {
  requests: RecordedRequest[]
}

function renderDetail(providerOverrides: Partial<Provider> = {}, behavior: WorldBehavior = {}): World {
  let stored: Provider = {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'DeepSeek',
    hasApiKey: true,
    ...providerOverrides,
  }
  // R70: models added through the POST route join the fetched list; removed
  // ones leave it (the pane refetches after both operations).
  const addedModels: Model[] = []
  const removedIds = new Set<string>()
  // R52/E60: the views always carry the effective saved price (absent =
  // unpriced) — the fake projects the provider's override onto the list.
  const modelsOf = (): ModelList => ({
    items: [...(behavior.models ?? MODELS).items, ...addedModels]
      .filter((candidate) => !removedIds.has(candidate.id))
      .map((candidate) => {
        const pricing = stored.models?.[candidate.id]?.pricing
        return {
          ...candidate,
          enabled: stored.models?.[candidate.id]?.enabled !== false,
          ...(pricing !== undefined ? { pricing } : {}),
        }
      }),
    nextCursor: null,
  })
  const record: RecordedRequest[] = []
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers/p_1' && request.method === 'PATCH') {
      if (behavior.patchStatus !== undefined) {
        return jsonResponse(behavior.patchStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as { models?: Record<string, ModelOverride> }
      if (body.models !== undefined) stored = { ...stored, models: body.models }
      return jsonResponse(200, stored)
    }
    if (path === '/api/v1/providers/p_1' && request.method === 'DELETE') return noContentResponse()
    if (path === '/api/v1/providers/p_1/models' && request.method === 'POST') {
      if (behavior.addStatus !== undefined) {
        return jsonResponse(behavior.addStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as { id: string } & Record<string, unknown>
      const view: Model = {
        id: body.id,
        providerId: 'p_1',
        label: (body.displayName as string | undefined) ?? body.id,
        contextWindow: (body.contextWindow as number | undefined) ?? 32768,
        maxOutput: (body.maxOutput as number | undefined) ?? 4096,
        enabled: body.enabled !== false,
        kind: (body.kind as Model['kind'] | undefined) ?? 'chat',
        custom: true,
      }
      addedModels.push(view)
      return jsonResponse(201, view)
    }
    if (path.startsWith('/api/v1/providers/p_1/models/') && request.method === 'DELETE') {
      if (behavior.removeStatus !== undefined) {
        return jsonResponse(behavior.removeStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      removedIds.add(decodeURIComponent(path.slice('/api/v1/providers/p_1/models/'.length)))
      return noContentResponse()
    }
    if (path === '/api/v1/providers/p_1/models') return jsonResponse(200, modelsOf())
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })

  function Fixture(): ReactNode {
    const [provider, setProvider] = useState<Provider>(stored)
    return (
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={createFakePlatform()}>
              <ApiProvider api={api as Api}>
                <ProviderDetail provider={provider} onSaved={setProvider} onRemoved={() => {}} />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>
    )
  }
  render(<Fixture />)
  return { requests: record }
}

const patches = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')

const drawer = (): HTMLElement => {
  const element = document.querySelector('[data-part="model-edit-drawer"]')
  if (element === null) throw new Error('the model drawer is not open')
  return element as HTMLElement
}

/** vaul's closing drawer waits for an animationend jsdom never fires. */
function settleDrawerClose(): void {
  const dialog = document.querySelector('[data-part="model-edit-drawer"]')
  if (dialog === null) return
  const computed = window.getComputedStyle(dialog as Element).animationName
  for (const animationName of new Set([computed, 'slideFromRight', 'slideToRight'])) {
    if (animationName === '' || animationName === 'none') continue
    const event = new Event('animationend')
    Object.defineProperty(event, 'animationName', { value: animationName })
    dialog.dispatchEvent(event)
  }
}

const saveButton = (): HTMLButtonElement => within(drawer()).getByRole('button', { name: '保存' }) as HTMLButtonElement

const M_B_OVERRIDE: ModelOverride = { contextWindow: 128000, reasoning: true, kind: 'chat' }
const M_B_EFFECTIVE = { contextWindow: 128000, maxOutput: 16384, reasoning: true }

async function openEdit(
  providerOverrides: Partial<Provider> = {},
  behavior: WorldBehavior = {},
): Promise<World> {
  const world = renderDetail(providerOverrides, behavior)
  fireEvent.click(await screen.findByRole('button', { name: '编辑 m-b' }))
  await screen.findByRole('dialog', { name: '编辑模型 M-B' })
  return world
}

describe('model edit drawer (specs/web R67, card C8)', () => {
  it('编辑 opens the drawer prefilled and sends nothing (E131, C7 placeholder fulfilled)', async () => {
    const world = await openEdit({
      models: { 'm-b': M_B_OVERRIDE },
      effectiveModels: { 'm-b': M_B_EFFECTIVE },
    })
    const fields = within(drawer())
    expect((fields.getByLabelText('模型 ID') as HTMLInputElement).value).toBe('m-b')
    expect((fields.getByLabelText('模型 ID') as HTMLInputElement).hasAttribute('disabled')).toBe(true)
    expect(fields.getByRole('button', { name: '文本' }).getAttribute('aria-pressed')).toBe('true')
    expect((fields.getByLabelText('上下文窗口') as HTMLInputElement).value).toBe('128000')
    expect((fields.getByLabelText('最大输出') as HTMLInputElement).value).toBe('')
    expect((fields.getByLabelText('推理') as HTMLSelectElement).value).toBe('true')
    expect(fields.getByText('生效：128000')).toBeTruthy()
    expect(fields.getByText('生效：16384')).toBeTruthy()
    expect(fields.getByText('生效：开')).toBeTruthy()
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('saving replaces exactly the target entry in the COMPLETE map (E136)', async () => {
    const world = await openEdit({
      models: { 'm-a': { contextWindow: 8192 }, 'm-b': M_B_OVERRIDE },
      effectiveModels: { 'm-b': M_B_EFFECTIVE },
    })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('显示名称'), { target: { value: 'DeepSeek Chat' } })
    fireEvent.change(fields.getByLabelText('最大输出'), { target: { value: '8192' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      models: {
        'm-a': { contextWindow: 8192 },
        'm-b': {
          contextWindow: 128000,
          maxOutput: 8192,
          reasoning: true,
          kind: 'chat',
          displayName: 'DeepSeek Chat',
        },
      },
    })
  })

  it('cleared and inherited fields stay absent from the entry (E137)', async () => {
    const world = await openEdit({
      models: { 'm-b': M_B_OVERRIDE },
      effectiveModels: { 'm-b': M_B_EFFECTIVE },
    })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('上下文窗口'), { target: { value: '' } })
    fireEvent.change(fields.getByLabelText('推理'), { target: { value: 'inherit' } })
    fireEvent.change(fields.getByLabelText('默认思考强度'), { target: { value: 'inherit' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'm-b': { kind: 'chat' } },
    })
  })

  it('placeholders and effective helper texts come from the view and effectiveModels (E138)', async () => {
    const world = renderDetail({
      effectiveModels: { 'm-a': { contextWindow: 8192, maxOutput: 4096, reasoning: false } },
    })
    fireEvent.click(await screen.findByRole('button', { name: '编辑 m-a' }))
    await screen.findByRole('dialog', { name: '编辑模型 M-A' })
    const fields = within(drawer())
    expect((fields.getByLabelText('上下文窗口') as HTMLInputElement).placeholder).toBe('8192（默认）')
    expect((fields.getByLabelText('最大输出') as HTMLInputElement).placeholder).toBe('4096（默认）')
    expect(fields.getByText('生效：8192')).toBeTruthy()
    expect(fields.getByText('生效：4096')).toBeTruthy()
    expect(fields.getByText('生效：关')).toBeTruthy()
    expect(patches(world.requests)).toHaveLength(0)
    world.requests.length = 0
  })

  it('invalid drafts render inline errors and disable the save (E139)', async () => {
    const world = await openEdit({
      models: { 'm-b': M_B_OVERRIDE },
      effectiveModels: { 'm-b': M_B_EFFECTIVE },
    })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('显示名称'), { target: { value: 'x'.repeat(81) } })
    expect(fields.getByText('显示名称不能超过 80 个字符。')).toBeTruthy()
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    fireEvent.change(fields.getByLabelText('显示名称'), { target: { value: 'ok' } })
    fireEvent.change(fields.getByLabelText('上下文窗口'), { target: { value: '0' } })
    expect(fields.getByText('上下文窗口必须是正整数。')).toBeTruthy()
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(patches(world.requests)).toHaveLength(0)
    fireEvent.change(fields.getByLabelText('上下文窗口'), { target: { value: '4096' } })
    expect(saveButton().hasAttribute('disabled')).toBe(false)
  })

  it('恢复默认 deletes the entry from the COMPLETE map (E140, E26 semantics)', async () => {
    const world = renderDetail({
      models: { 'm-a': { contextWindow: 8192 }, 'm-b': M_B_OVERRIDE },
      effectiveModels: { 'm-b': M_B_EFFECTIVE },
    })
    fireEvent.click(await screen.findByRole('button', { name: '编辑 m-a' }))
    await screen.findByRole('dialog', { name: '编辑模型 M-A' })
    const reset = within(drawer()).getByRole('button', { name: '恢复默认' })
    expect(reset.hasAttribute('disabled')).toBe(false)
    fireEvent.click(reset)
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'm-b': { contextWindow: 128000, reasoning: true, kind: 'chat' } },
    })
  })

  it('恢复默认 is disabled for a model without an override (E140 given)', async () => {
    await openEdit()
    expect(within(drawer()).getByRole('button', { name: '恢复默认' }).hasAttribute('disabled')).toBe(true)
  })

  it('a failed save keeps the drawer open with the draft and the inline error (R67 failure path)', async () => {
    const world = await openEdit(
      { models: { 'm-b': M_B_OVERRIDE }, effectiveModels: { 'm-b': M_B_EFFECTIVE } },
      { patchStatus: 500 },
    )
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('显示名称'), { target: { value: 'Draft' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect((await screen.findByText('保存失败，请重试。')).getAttribute('data-part')).toBe('model-drawer-error')
    expect(screen.queryByRole('dialog', { name: '编辑模型 M-B' })).not.toBeNull()
    expect((fields.getByLabelText('显示名称') as HTMLInputElement).value).toBe('Draft')
  })

  it('cancel closes the drawer without any request', async () => {
    const world = await openEdit({ models: { 'm-b': M_B_OVERRIDE }, effectiveModels: { 'm-b': M_B_EFFECTIVE } })
    fireEvent.click(within(drawer()).getByRole('button', { name: '取消' }))
    settleDrawerClose()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑模型 M-B' })).toBeNull())
    expect(patches(world.requests)).toHaveLength(0)
  })
})

describe('model add entry (specs/web R68/R70, card C8/C12)', () => {
  it('添加模型 opens the add drawer whose suggestions are the un-overridden synced ids (E141)', async () => {
    const world = renderDetail({ models: { 'm-a': { contextWindow: 8192 } } })
    // The entry renders before the models query resolves, so the click must
    // wait for the list first.
    await screen.findByRole('button', { name: '编辑 m-a' })
    fireEvent.click(screen.getByRole('button', { name: '添加模型' }))
    await screen.findByRole('dialog', { name: '添加模型' })
    const fields = within(drawer())
    const id = fields.getByLabelText('模型 ID') as HTMLInputElement
    expect(id.value).toBe('')
    expect(id.hasAttribute('disabled')).toBe(false)
    const suggestions = Array.from(drawer().querySelectorAll('datalist option')).map((option) =>
      option.getAttribute('value'),
    )
    expect(suggestions).toEqual(['m-b', 'm-c'])
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('saving a free id POSTs the new-model route and the row appears (E148, R70)', async () => {
    const world = renderDetail({ models: { 'm-a': { contextWindow: 8192 } } })
    await screen.findByRole('button', { name: '编辑 m-a' })
    fireEvent.click(screen.getByRole('button', { name: '添加模型' }))
    await screen.findByRole('dialog', { name: '添加模型' })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('模型 ID'), { target: { value: 'my-gw/model-x' } })
    fireEvent.click(fields.getByRole('button', { name: '嵌入' }))
    fireEvent.click(fields.getByRole('switch', { name: '启用' }))
    fireEvent.click(saveButton())
    await waitFor(() =>
      expect(world.requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/providers/p_1/models')).toBe(
        true,
      ),
    )
    const post = world.requests.find((r) => r.method === 'POST' && r.url.pathname === '/api/v1/providers/p_1/models')
    expect(JSON.parse(post?.bodyText ?? '')).toEqual({ id: 'my-gw/model-x', kind: 'embedding', enabled: false })
    // No PATCH rides along — the add no longer goes through the models map.
    expect(patches(world.requests)).toHaveLength(0)
    // The drawer closes and the refetched list carries the custom row.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '添加模型' })).toBeNull())
    expect(await screen.findByText('自定义')).toBeTruthy()
    expect(document.querySelector('[data-part="provider-model"][data-model="my-gw/model-x"]')).not.toBeNull()
  })

  it('a failed add keeps the drawer open with the inline error and the draft (R67 failure path, R70)', async () => {
    const world = renderDetail({ models: { 'm-a': { contextWindow: 8192 } } }, { addStatus: 500 })
    await screen.findByRole('button', { name: '编辑 m-a' })
    fireEvent.click(screen.getByRole('button', { name: '添加模型' }))
    await screen.findByRole('dialog', { name: '添加模型' })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('模型 ID'), { target: { value: 'my-gw/model-x' } })
    fireEvent.click(saveButton())
    await waitFor(() =>
      expect(world.requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/providers/p_1/models')).toBe(
        true,
      ),
    )
    expect((await screen.findByText('保存失败，请重试。')).getAttribute('data-part')).toBe('model-drawer-error')
    expect(screen.queryByRole('dialog', { name: '添加模型' })).not.toBeNull()
    expect((fields.getByLabelText('模型 ID') as HTMLInputElement).value).toBe('my-gw/model-x')
  })

  it.each([
    ['', '模型 ID 不能为空。'],
    ['my model', '模型 ID 含无效字符。'],
    ['m-a', '该模型已配置，请使用「编辑」。'],
    ['m-b', '该模型已配置，请使用「编辑」。'],
  ])('id %j is rejected inline with no request (E149, R70)', async (id, message) => {
    const world = renderDetail({ models: { 'm-a': { contextWindow: 8192 } } })
    await screen.findByRole('button', { name: '编辑 m-a' })
    fireEvent.click(screen.getByRole('button', { name: '添加模型' }))
    await screen.findByRole('dialog', { name: '添加模型' })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('模型 ID'), { target: { value: id } })
    expect(fields.getByText(message)).toBeTruthy()
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(world.requests.filter((r) => r.method === 'POST' || r.method === 'PATCH')).toHaveLength(0)
  })

  it('the entry stays usable when every synced model already has an override (E151, R70)', async () => {
    renderDetail({
      models: { 'm-a': { contextWindow: 8192 }, 'm-b': M_B_OVERRIDE, 'm-c': { enabled: true } },
      effectiveModels: { 'm-b': M_B_EFFECTIVE },
    })
    await screen.findByRole('button', { name: '编辑 m-a' })
    expect((screen.getByRole('button', { name: '添加模型' }) as HTMLButtonElement).hasAttribute('disabled')).toBe(false)
  })

  it('the entry stays usable while the pane has no synced models at all (E151, R70)', async () => {
    renderDetail({}, { models: { items: [], nextCursor: null } })
    // The R78 empty block shows the stored-key hint (harness provider keeps a key).
    await screen.findByText('API 密钥已保存，请点击第一个模型以完成配置。')
    expect((screen.getByRole('button', { name: '添加模型' }) as HTMLButtonElement).hasAttribute('disabled')).toBe(false)
  })
})

describe('custom model rows (specs/web R70, card C12)', () => {
  it('a custom:true row shows the 自定义 tag and the 移除 action; synced rows show neither (E150)', async () => {
    renderDetail(
      {},
      {
        models: {
          items: [
            model('m-b'),
            model('m-x', { contextWindow: 32768, maxOutput: 4096, custom: true }),
          ],
          nextCursor: null,
        },
      },
    )
    await screen.findByRole('button', { name: '编辑 m-b' })
    const customRow = document.querySelector('[data-part="provider-model"][data-model="m-x"]') as HTMLElement
    expect((customRow.querySelector('[data-part="model-tag-custom"]') as HTMLElement).textContent).toBe('自定义')
    expect(customRow.querySelector('[data-part="model-remove"]')).not.toBeNull()
    const syncedRow = document.querySelector('[data-part="provider-model"][data-model="m-b"]') as HTMLElement
    expect(syncedRow.querySelector('[data-part="model-tag-custom"]')).toBeNull()
    expect(syncedRow.querySelector('[data-part="model-remove"]')).toBeNull()
  })

  it('移除 DELETEs the model route once and the row disappears (E150)', async () => {
    const world = renderDetail(
      {},
      {
        models: {
          items: [model('m-b'), model('m-x', { custom: true })],
          nextCursor: null,
        },
      },
    )
    await screen.findByRole('button', { name: '编辑 m-b' })
    fireEvent.click(screen.getByRole('button', { name: '移除 m-x' }))
    await waitFor(() =>
      expect(world.requests.some((r) => r.method === 'DELETE' && r.url.pathname === '/api/v1/providers/p_1/models/m-x')).toBe(
        true,
      ),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: '移除 m-x' })).toBeNull())
    expect(document.querySelector('[data-part="provider-model"][data-model="m-x"]')).toBeNull()
    // The provider cache dropped the override (no override ever existed for m-x).
    expect(patches(world.requests)).toHaveLength(0)
    expect(screen.getByRole('button', { name: '编辑 m-b' })).toBeTruthy()
  })

  it('a failed removal toasts and keeps the row (R70 failure path)', async () => {
    renderDetail(
      {},
      {
        removeStatus: 500,
        models: { items: [model('m-x', { custom: true })], nextCursor: null },
      },
    )
    fireEvent.click(await screen.findByRole('button', { name: '移除 m-x' }))
    expect(await screen.findByText('保存失败，请重试。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '移除 m-x' })).toBeTruthy()
  })
})
