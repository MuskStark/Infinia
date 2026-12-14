/*
 * ProviderDetail's model-list section (specs/web R64/R65, card C7): the
 * toggle flows against the real detail pane — the single-model switch PATCHes
 * exactly the COMPLETE `models` map (E127), the group switch lands one PATCH
 * for the whole group (E126), a failed PATCH rolls the optimistic cache back
 * with only a toast (E128), and the 编辑 button opens the per-model drawer
 * with no request of its own (E131, card C8 filled the seam).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useState, type ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'
import type { ModelList, ModelOverride, Provider } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import { createFakePlatform } from '../../../test/fakePlatform.js'
import { initI18n } from '../../../i18n/index.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { ProviderDetail } from '../ProviderDetail.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const item = (id: string, overrides: Partial<ModelList['items'][number]> = {}): ModelList['items'][number] => ({
  id,
  providerId: 'p_1',
  label: id.toUpperCase(),
  contextWindow: 8192,
  maxOutput: 4096,
  ...overrides,
})

interface DetailBehavior {
  patchStatus?: number
}

function renderDetail(
  providerOverrides: Partial<Provider> = {},
  behavior: DetailBehavior = {},
): { requests: RecordedRequest[] } {
  let stored: Provider = {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'DeepSeek',
    hasApiKey: true,
    ...providerOverrides,
  }
  const modelsOf = (): ModelList => ({
    items: [
      item('m-a', { kind: 'chat' }),
      item('m-b', { kind: 'chat', contextWindow: 128000 }),
      item('m-c', { kind: 'chat' }),
    ].map((candidate) => ({ ...candidate, enabled: stored.models?.[candidate.id]?.enabled !== false })),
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
              <ApiProvider api={api}>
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

const rowSwitch = (id: string): HTMLElement => screen.getByRole('switch', { name: `启用 ${id}` })

describe('ProviderDetail model list (specs/web R64/R65, card C7)', () => {
  it('toggling one model PATCHes the COMPLETE map, other overrides intact (E127)', async () => {
    const { requests } = renderDetail({
      models: { 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true } },
      effectiveModels: {
        'm-a': { contextWindow: 8192, maxOutput: 4096, reasoning: false },
        'm-b': { contextWindow: 128000, maxOutput: 16384, reasoning: true },
      },
    })
    fireEvent.click(await screen.findByRole('switch', { name: '启用 m-b' }))
    await waitFor(() => expect(patches(requests)).toHaveLength(1))
    expect(JSON.parse(patches(requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'm-a': { contextWindow: 8192 }, 'm-b': { reasoning: true, enabled: false } },
    })
  })

  it('enabling a model without an override creates exactly {enabled:true} (E127)', async () => {
    const { requests } = renderDetail()
    // m-a renders enabled by default (absent override), so flip it off then on.
    fireEvent.click(await screen.findByRole('switch', { name: '启用 m-c' }))
    await waitFor(() => expect(patches(requests)).toHaveLength(1))
    fireEvent.click(await screen.findByRole('switch', { name: '启用 m-c' }))
    await waitFor(() => expect(patches(requests)).toHaveLength(2))
    expect(JSON.parse(patches(requests)[1]?.bodyText ?? '')).toEqual({
      models: { 'm-c': { enabled: true } },
    })
  })

  it('the group switch lands ONE PATCH with the complete map for the group (E126)', async () => {
    const { requests } = renderDetail({
      models: { 'm-a': { enabled: false }, 'm-b': { reasoning: true } },
      effectiveModels: {
        'm-a': { contextWindow: 8192, maxOutput: 4096, reasoning: false },
        'm-b': { contextWindow: 128000, maxOutput: 16384, reasoning: true },
      },
    })
    const groupSwitch = await screen.findByRole('switch', { name: '整组启用' })
    expect(groupSwitch.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(groupSwitch)
    await waitFor(() => expect(patches(requests)).toHaveLength(1))
    expect(JSON.parse(patches(requests)[0]?.bodyText ?? '')).toEqual({
      models: { 'm-a': { enabled: true }, 'm-b': { reasoning: true, enabled: true }, 'm-c': { enabled: true } },
    })
  })

  it('a failed PATCH rolls the switch back with only a toast (E128)', async () => {
    const { requests } = renderDetail({}, { patchStatus: 500 })
    const m_a = await screen.findByRole('switch', { name: '启用 m-a' })
    expect(m_a.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(m_a)
    await waitFor(() => expect(patches(requests)).toHaveLength(1))
    await screen.findByText('保存失败，请重试。')
    await waitFor(() => expect(rowSwitch('m-a').getAttribute('aria-checked')).toBe('true'))
  })

  it('the 编辑 button opens the per-model drawer without a request (E131, card C8)', async () => {
    const { requests } = renderDetail()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 m-a' }))
    expect(await screen.findByRole('dialog', { name: '编辑模型 M-A' })).toBeTruthy()
    expect(patches(requests)).toHaveLength(0)
  })

  it('shows 推理 only when the effective facts carry it (E129)', async () => {
    renderDetail({
      models: { 'm-b': { reasoning: true } },
      effectiveModels: { 'm-b': { contextWindow: 128000, maxOutput: 16384, reasoning: true } },
    })
    await screen.findByRole('switch', { name: '启用 m-b' })
    const rowB = document.querySelector('[data-part="provider-model"][data-model="m-b"]') as HTMLElement
    expect(rowB.querySelector('[data-part="model-tag-reasoning"]')).toBeTruthy()
    const rowA = document.querySelector('[data-part="provider-model"][data-model="m-a"]') as HTMLElement
    expect(rowA.querySelector('[data-part="model-tag-reasoning"]')).toBeNull()
  })
})
