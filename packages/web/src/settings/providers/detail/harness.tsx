/*
 * Shared render harness for the detail-header/api-host tests (specs/web
 * R50–R52, card C3): mounts the real ProviderDetail under the provider
 * stack (QueryClient + Api seam + Platform + dialog/toast hosts) against a
 * recording fake Api, in the style of ProvidersPage.test.tsx. The PATCH
 * route applies every carried field wholesale, so tests assert request
 * bodies, not server behaviour.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { vi } from 'vitest'
import type { Api } from '@infinia/v2-client'
import type { ModelList, Provider } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../../chat/session/api.js'
import {
  createFakeApi,
  jsonResponse,
  noContentResponse,
  type RecordedRequest,
} from '../../../test/chatHarness.js'
import { createFakePlatform, type FakePlatform } from '../../../test/fakePlatform.js'
import { initI18n } from '../../../i18n/index.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { ProviderDetail } from '../ProviderDetail.js'

export async function initDetailI18n(): Promise<void> {
  await initI18n()
}

/** The synced model list — every detail mount fetches it once. */
export const MODELS: ModelList = {
  items: [
    { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096 },
    { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384 },
  ],
  nextCursor: null,
}

/**
 * A preset-catalogue instance of deepseek: its catalogue default host is
 * `https://api.deepseek.com` (presets.ts), so a stored `/v1` suffix makes
 * the reset-to-preset affordance armable.
 */
export function deepseekProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'DeepSeek',
    presetId: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    hasApiKey: true,
    ...overrides,
  }
}

/** Configurable answers for the routes a test wants to steer. */
export interface DetailBehavior {
  /** Makes the PATCH route fail with this status (rollback paths). */
  patchStatus?: number
}

export interface DetailWorld {
  requests: RecordedRequest[]
  platform: FakePlatform
  onSaved: ReturnType<typeof vi.fn>
  onRemoved: ReturnType<typeof vi.fn>
  /** The fake's stored provider (mutated by every PATCH it answered). */
  stored(): Provider
  deleted(): boolean
}

/**
 * Mimics the page's cache flow: the fixture keeps the provider in state and
 * every onSaved (optimistic guess, server answer, rollback) replaces it —
 * the same way ProvidersPage.putProvider feeds the detail pane.
 */
function DetailFixture({
  initial,
  api,
  platform,
  onSaved,
  onRemoved,
}: {
  initial: Provider
  api: Api
  platform: FakePlatform
  onSaved: (provider: Provider) => void
  onRemoved: (providerId: string) => void
}): ReactNode {
  const [provider, setProvider] = useState(initial)
  const handleSaved = (saved: Provider): void => {
    setProvider(saved)
    onSaved(saved)
  }
  return (
    <PlatformProvider platform={platform}>
      <ApiProvider api={api}>
        <ProviderDetail provider={provider} onSaved={handleSaved} onRemoved={onRemoved} />
      </ApiProvider>
    </PlatformProvider>
  )
}

/** Stateful fake + mounted ProviderDetail; returns the recording seams. */
export function renderDetail(
  overrides: Partial<Provider> = {},
  behavior: DetailBehavior = {},
): DetailWorld {
  let stored = deepseekProvider(overrides)
  let isDeleted = false
  const record: RecordedRequest[] = []
  const platform = createFakePlatform()
  const onSaved = vi.fn()
  const onRemoved = vi.fn()
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers/p_1' && request.method === 'PATCH') {
      if (behavior.patchStatus !== undefined) {
        return jsonResponse(behavior.patchStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      // The PATCH body is a UpdateProviderBody — apiKey/headers are
      // write-only and never part of the Provider response type, so read
      // them untyped; `headers` surfaces as `headerNames` only (R48).
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider> & {
        apiKey?: string
        headers?: Record<string, string>
      }
      if (body.name !== undefined) stored = { ...stored, name: body.name }
      if (body.baseUrl !== undefined) stored = { ...stored, baseUrl: body.baseUrl }
      if (body.enabled !== undefined) stored = { ...stored, enabled: body.enabled }
      if (body.apiKey !== undefined) stored = { ...stored, hasApiKey: true }
      if (body.headers !== undefined) stored = { ...stored, headerNames: Object.keys(body.headers) }
      return jsonResponse(200, stored)
    }
    if (path === '/api/v1/providers/p_1' && request.method === 'DELETE') {
      isDeleted = true
      return noContentResponse()
    }
    if (path === '/api/v1/providers/p_1/models') return jsonResponse(200, MODELS)
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <DetailFixture initial={stored} api={api} platform={platform} onSaved={onSaved} onRemoved={onRemoved} />
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return {
    requests: record,
    platform,
    onSaved,
    onRemoved,
    stored: () => stored,
    deleted: () => isDeleted,
  }
}

/** Every PATCH recorded against p_1. */
export function providerPatches(requests: RecordedRequest[]): RecordedRequest[] {
  return requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')
}
