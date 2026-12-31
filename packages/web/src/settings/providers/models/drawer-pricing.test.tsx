/*
 * The model drawer's 价格区 and the api-mode list rows (specs/web R169 ④⑤,
 * E292; split from drawer.test.tsx to keep both under the 500-line rule):
 * against the real detail pane with a recording fake Api (zh copy) — catalog
 * prefill present for a USD-priced id and absent under CNY / for an unpriced
 * id, saved prices opening verbatim without the hint, the pair/invalid inline
 * errors sending nothing, `pricing` riding the wholesale `models` PATCH with
 * siblings preserved and disappearing when both legs are cleared, and the
 * rows' price line / 未设价格 badge in api mode vs nothing in free mode.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'
import type { ModelList, Model, ModelOverride, Provider } from '@infinia/v2-protocol'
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

const saveButton = (): HTMLButtonElement => within(drawer()).getByRole('button', { name: '保存' }) as HTMLButtonElement

describe('model drawer pricing (specs/web R169 ④, E292)', () => {
  const API_USD = { billingMode: 'api' as const, currency: 'USD' as const }
  const API_CNY = { billingMode: 'api' as const, currency: 'CNY' as const }
  const GPT4O_LIST = { items: [model('gpt-4o', { label: 'GPT-4o' }), model('m-b')], nextCursor: null }

  async function openEditNamed(id: string, label: string, providerOverrides: Partial<Provider> = {}, behavior: WorldBehavior = {}): Promise<World> {
    const world = renderDetail(providerOverrides, behavior)
    fireEvent.click(await screen.findByRole('button', { name: `编辑 ${id}` }))
    await screen.findByRole('dialog', { name: `编辑模型 ${label}` })
    return world
  }

  it('a catalog-priced id prefills both legs under the provider currency with the hint (E292 m-a)', async () => {
    const world = await openEditNamed('gpt-4o', 'GPT-4o', API_USD, { models: GPT4O_LIST })
    const fields = within(drawer())
    expect((fields.getByLabelText('输入价格') as HTMLInputElement).value).toBe('2.5')
    expect((fields.getByLabelText('输出价格') as HTMLInputElement).value).toBe('10')
    expect(fields.getByText('已按公开价格预填，保存后生效').getAttribute('data-part')).toBe('model-pricing-hint')
    // The unit rides both the label suffix and the helper line (zh copy).
    expect((document.querySelector('[data-part="model-field-pricing-input-unit"]') as HTMLElement).textContent).toContain('$ / 100 万 token')
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('no prefill under a currency the catalog does not price (catalog is USD-only today)', async () => {
    const world = await openEditNamed('gpt-4o', 'GPT-4o', API_CNY, { models: GPT4O_LIST })
    const fields = within(drawer())
    expect((fields.getByLabelText('输入价格') as HTMLInputElement).value).toBe('')
    expect((fields.getByLabelText('输出价格') as HTMLInputElement).value).toBe('')
    expect(fields.queryByText('已按公开价格预填，保存后生效')).toBeNull()
    expect((document.querySelector('[data-part="model-field-pricing-input-unit"]') as HTMLElement).textContent).toContain(
      '¥ / 100 万 token',
    )
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('no prefill for an id the catalog does not know (E292 m-b)', async () => {
    await openEditNamed('m-b', 'M-B', API_CNY)
    const fields = within(drawer())
    expect((fields.getByLabelText('输入价格') as HTMLInputElement).value).toBe('')
    expect((fields.getByLabelText('输出价格') as HTMLInputElement).value).toBe('')
    expect(fields.queryByText('已按公开价格预填，保存后生效')).toBeNull()
  })

  it('a saved price opens verbatim without the prefill hint — even when the catalog has one', async () => {
    const world = await openEditNamed('gpt-4o', 'GPT-4o', { ...API_USD, models: { 'gpt-4o': { contextWindow: 4000, pricing: { input: 1, output: 4 } } } }, {
      models: GPT4O_LIST,
    })
    const fields = within(drawer())
    expect((fields.getByLabelText('输入价格') as HTMLInputElement).value).toBe('1')
    expect((fields.getByLabelText('输出价格') as HTMLInputElement).value).toBe('4')
    expect(fields.queryByText('已按公开价格预填，保存后生效')).toBeNull()
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('saving the prefilled legs as-is writes the catalog values (E292 m-a 原样保存)', async () => {
    const world = await openEditNamed('gpt-4o', 'GPT-4o', API_USD, { models: GPT4O_LIST })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'gpt-4o': { kind: 'chat', pricing: { input: 2.5, output: 10 } } },
    })
  })

  it('a negative price is an inline error and sends nothing (E292 -1)', async () => {
    const world = await openEditNamed('m-b', 'M-B', API_CNY)
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('输入价格'), { target: { value: '-1' } })
    expect(fields.getByText('价格必须是不小于 0 的数字。').getAttribute('data-part')).toBe('model-pricing-input-error')
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('a half-filled pair is the inline pair error and sends nothing (E292 只填输入)', async () => {
    const world = await openEditNamed('m-b', 'M-B', API_CNY)
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('输入价格'), { target: { value: '0.5' } })
    expect(fields.getByText('输入与输出价格必须同时填写。').getAttribute('data-part')).toBe('model-pricing-output-error')
    expect(saveButton().hasAttribute('disabled')).toBe(true)
    fireEvent.change(fields.getByLabelText('输出价格'), { target: { value: '3' } })
    expect(fields.queryByText('输入与输出价格必须同时填写。')).toBeNull()
    expect(saveButton().hasAttribute('disabled')).toBe(false)
    expect(patches(world.requests)).toHaveLength(0)
  })

  it('a valid pair saves `pricing` into the entry with siblings preserved (E292 0.5 / 3, S-15 R43)', async () => {
    const world = await openEditNamed('m-b', 'M-B', { ...API_CNY, models: { 'm-a': { contextWindow: 8192 } } })
    const fields = within(drawer())
    fireEvent.change(fields.getByLabelText('输入价格'), { target: { value: '0.5' } })
    fireEvent.change(fields.getByLabelText('输出价格'), { target: { value: '3' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      models: {
        'm-a': { contextWindow: 8192 },
        'm-b': { kind: 'chat', pricing: { input: 0.5, output: 3 } },
      },
    })
  })

  it('clearing both legs removes `pricing` from the entry (E292 清空)', async () => {
    const world = await openEditNamed('m-a', 'M-A', {
      ...API_CNY,
      models: { 'm-a': { contextWindow: 8192, pricing: { input: 2, output: 8 } }, 'm-b': { kind: 'chat' } },
    })
    const fields = within(drawer())
    expect((fields.getByLabelText('输入价格') as HTMLInputElement).value).toBe('2')
    expect((fields.getByLabelText('输出价格') as HTMLInputElement).value).toBe('8')
    expect(fields.queryByText('已按公开价格预填，保存后生效')).toBeNull()
    fireEvent.change(fields.getByLabelText('输入价格'), { target: { value: '' } })
    fireEvent.change(fields.getByLabelText('输出价格'), { target: { value: '' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    // `kind` always rides (the form replaces the entry wholesale, S-15 R43) —
    // the price key alone disappears.
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'm-a': { kind: 'chat', contextWindow: 8192 }, 'm-b': { kind: 'chat' } },
    })
  })

  it('a non-api provider keeps a saved price the form cannot display (wholesale-save discipline)', async () => {
    const world = await openEditNamed('m-a', 'M-A', { models: { 'm-a': { contextWindow: 8192, pricing: { input: 2, output: 8 } } } })
    const fields = within(drawer())
    expect(fields.queryByLabelText('输入价格')).toBeNull()
    expect(fields.queryByLabelText('输出价格')).toBeNull()
    expect(fields.queryByLabelText('上下文窗口') === null).toBe(false)
    fireEvent.change(fields.getByLabelText('上下文窗口'), { target: { value: '16384' } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    const body = JSON.parse(patches(world.requests)[0]?.bodyText ?? '') as { models: Record<string, ModelOverride> }
    expect(body.models['m-a']?.pricing).toEqual({ input: 2, output: 8 })
  })
})

describe('api-mode model rows (specs/web R169 ⑤, E292)', () => {
  it('a priced row shows the price line and an unpriced row the 未设价格 badge', async () => {
    const world = renderDetail(
      { billingMode: 'api', currency: 'CNY', models: { 'm-a': { pricing: { input: 2, output: 8 } } } },
    )
    await screen.findByRole('button', { name: '编辑 m-a' })
    const pricedRow = document.querySelector('[data-part="provider-model"][data-model="m-a"]') as HTMLElement
    expect((pricedRow.querySelector('[data-part="model-pricing-line"]') as HTMLElement).textContent).toBe(
      '输入 2 · 输出 8 CNY / 1M',
    )
    const unpricedRow = document.querySelector('[data-part="provider-model"][data-model="m-b"]') as HTMLElement
    expect((unpricedRow.querySelector('[data-part="model-unpriced"]') as HTMLElement).textContent).toBe('未设价格')
    expect(world.requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
  })

  it('a free-mode provider renders no 价格区, no price lines and no badges (E292 free given)', async () => {
    renderDetail({ models: { 'm-a': { pricing: { input: 2, output: 8 } } } })
    await screen.findByRole('button', { name: '编辑 m-a' })
    fireEvent.click(screen.getByRole('button', { name: '编辑 m-a' }))
    await screen.findByRole('dialog', { name: '编辑模型 M-A' })
    expect(document.querySelector('[data-part="model-pricing"]')).toBeNull()
    expect(within(drawer()).queryByLabelText('输入价格')).toBeNull()
    expect(document.querySelector('[data-part="model-pricing-line"]')).toBeNull()
    expect(document.querySelector('[data-part="model-unpriced"]')).toBeNull()
  })
})
