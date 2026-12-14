import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState, type ReactNode } from 'react'
import type { Provider, TestResult } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../../../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../../test/chatHarness.js'
import { createFakePlatform } from '../../../../test/fakePlatform.js'
import { initI18n } from '../../../../i18n/index.js'
import { PlatformProvider } from '../../../../platform/PlatformProvider.js'
import { ProviderDetail } from '../../ProviderDetail.js'

/**
 * R69〔2026-12-05 补, card C10〕 provider-level wiring through the real
 * ProviderDetail: 测试连接 keeps its R24 no-body probe and additionally
 * checks the first ENABLED model (skipping an override-disabled one, E147),
 * the detail line follows the piggybacked check, and the model list rows
 * show the same status dot.
 */

const MODELS = {
  items: [
    { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096 },
    { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384 },
  ],
  nextCursor: null,
}

function provider(): Provider {
  return {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'DeepSeek',
    hasApiKey: true,
    models: { 'm-b': { enabled: false } },
  }
}

function testResponse(result: TestResult): Response {
  return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

interface ParkedProbe {
  request: { modelId?: string | undefined }
  resolve(result: TestResult): void
}

interface World {
  requests: RecordedRequest[]
  probes: ParkedProbe[]
}

function renderDetailWithTests(): World {
  let stored = provider()
  const probes: ParkedProbe[] = []
  const record: RecordedRequest[] = []
  const platform = createFakePlatform()
  const onSaved = vi.fn()
  const onRemoved = vi.fn()
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers/p_1/test') {
      const body =
        request.bodyText === null || request.bodyText === '' ? {} : (JSON.parse(request.bodyText) as { modelId?: string })
      if (body.modelId === undefined) return testResponse({ ok: true, latencyMs: 3 })
      // The {modelId} probe parks on a manual promise.
      return new Promise<Response>((resolve) => {
        probes.push({
          request: { modelId: body.modelId },
          resolve: (result) => {
            resolve(testResponse(result))
          },
        })
      })
    }
    if (path === '/api/v1/providers/p_1/models') return jsonResponse(200, MODELS)
    if (path === '/api/v1/providers/p_1' && request.method === 'PATCH') return jsonResponse(200, stored)
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  function Fixture(): ReactNode {
    const [current, setCurrent] = useState(stored)
    return (
      <PlatformProvider platform={platform}>
        <ApiProvider api={api}>
          <ProviderDetail
            provider={current}
            onSaved={(saved) => {
              setCurrent(saved)
              onSaved(saved)
            }}
            onRemoved={onRemoved}
          />
        </ApiProvider>
      </PlatformProvider>
    )
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <Fixture />
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record, probes }
}

afterEach(cleanup)

describe('检测 piggybacks the first enabled model (R69/E147)', () => {
  it('sends the no-body probe first, then exactly one {modelId} probe for m-a (skipping disabled m-b)', async () => {
    await initI18n()
    const world = renderDetailWithTests()
    // The piggyback target is the first enabled SYNCED model — wait for the
    // model list to render so the wiring has its `firstModelId`.
    await screen.findByText('Model A')
    fireEvent.click(await screen.findByRole('button', { name: '检测' }))
    await waitFor(() =>
      expect(world.requests.some((request) => request.url.pathname === '/api/v1/providers/p_1/test')).toBe(true),
    )
    const testCalls = world.requests.filter((request) => request.url.pathname === '/api/v1/providers/p_1/test')
    // The first probe carries NO modelId (R24 byte-compat).
    expect(testCalls[0]?.bodyText).toBe(null)
    // The piggybacked probe targets the first ENABLED model only.
    await waitFor(() => expect(testCalls.length).toBeGreaterThanOrEqual(2))
    expect(testCalls.filter((call) => call.bodyText !== null)).toHaveLength(1)
    expect(JSON.parse(testCalls[1]?.bodyText ?? '')).toEqual({ modelId: 'm-a' })
    expect(JSON.parse(testCalls[1]?.bodyText ?? '')).not.toEqual({ modelId: 'm-b' })
  })

  it('follows the piggybacked check in the detail line and shares the dot with the list row', async () => {
    await initI18n()
    const world = renderDetailWithTests()
    await screen.findByText('Model A')
    fireEvent.click(await screen.findByRole('button', { name: '检测' }))
    await waitFor(() => expect(world.probes.length).toBeGreaterThanOrEqual(1))
    expect(await screen.findByText('m-a · 检查中…')).toBeTruthy()
    // The model list row shares the checking dot.
    const row = document.querySelector('[data-part="provider-model"][data-model="m-a"]') as HTMLElement
    expect(row.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('checking')

    world.probes[0]!.resolve({ ok: true, latencyMs: 12, modelId: 'm-a' })
    expect(await screen.findByText('m-a · 12 ms')).toBeTruthy()
    const after = document.querySelector('[data-part="provider-model"][data-model="m-a"]') as HTMLElement
    expect(after.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('ok')
    expect(within(after).getByRole('button', { name: '检查 m-a' })).toBeTruthy()
  })
})
