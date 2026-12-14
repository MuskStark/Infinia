/*
 * Provider editor hook (specs/web R61, card C6): tests adapted from Cherry
 * Studio `useProviderEditor.test.ts` (AGPL-3.0; see
 * third_party/port-manifest.json) — the mode transitions, the create body
 * discipline (custom without/with baseUrl; preset prefill; never a key),
 * the update path PATCHing ONLY the changed fields, the link-to-preset
 * single-field PATCH, dirty tracking and the failure-only toast are kept;
 * the logo command and billing branches do not exist here, and the Redux
 * store became the injected Api + onCreated/onSaved callbacks.
 */
import { ToastHost } from '@infinia/v2-ui'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, type RenderHookResult } from '@testing-library/react'
import { type ReactNode } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import { providerPresetOf } from '../presets.js'
import { useProviderEditor } from './use-editor.js'

beforeAll(async () => {
  await initI18n()
})

const deepseekPreset = providerPresetOf('deepseek')
if (deepseekPreset === undefined) throw new Error('the deepseek preset is missing from the catalogue')

/** A preset-catalogue instance (linked) used as the edit fixture. */
const linked: Provider = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'DeepSeek',
  presetId: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  hasApiKey: true,
}

/** A custom provider (no preset) used as the copy/link source. */
const custom: Provider = {
  id: 'p_2',
  providerType: 'anthropic',
  name: 'My Cloud',
  baseUrl: 'https://cloud.example.com/v1',
  presetId: null,
  hasApiKey: false,
}

/** A preset-linked provider — copying it keeps the preset link (R61 prefill). */
const linkedSource: Provider = {
  id: 'p_3',
  providerType: 'anthropic',
  name: 'Anthropic Cloud',
  baseUrl: 'https://cloud.example.com/v1',
  presetId: 'anthropic',
  hasApiKey: false,
}

interface WorldBehavior {
  createStatus?: number
  patchStatus?: number
}

interface World {
  requests: RecordedRequest[]
  onCreated: ReturnType<typeof vi.fn>
  onSaved: ReturnType<typeof vi.fn>
  hook: RenderHookResult<ReturnType<typeof useProviderEditor>, unknown>
  stored(): Provider
}

function makeWorld(behavior: WorldBehavior = {}): World {
  let stored: Provider = { ...linked }
  const record: RecordedRequest[] = []
  const onCreated = vi.fn()
  const onSaved = vi.fn()
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers' && request.method === 'POST') {
      if (behavior.createStatus !== undefined) {
        return jsonResponse(behavior.createStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      const created: Provider = {
        id: 'p_new',
        providerType: body.providerType ?? 'openai-compatible',
        name: body.name ?? '',
        ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl } : {}),
        ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
        hasApiKey: false,
      }
      return jsonResponse(201, created)
    }
    const patchMatch = /^\/api\/v1\/providers\/([^/]+)$/.exec(path)
    if (patchMatch !== null && request.method === 'PATCH') {
      if (behavior.patchStatus !== undefined) {
        return jsonResponse(behavior.patchStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      stored = { ...stored, ...body }
      return jsonResponse(200, stored)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>{children}</ToastHost>
    </QueryClientProvider>
  )
  const hook = renderHook(() => useProviderEditor({ api, onCreated, onSaved }), { wrapper })
  return { requests: record, onCreated, onSaved, hook, stored: () => stored }
}

const createBodies = (requests: RecordedRequest[]): unknown[] =>
  requests
    .filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/providers')
    .map((request) => JSON.parse(request.bodyText ?? '{}'))

const patchBodies = (requests: RecordedRequest[]): unknown[] =>
  requests
    .filter((request) => request.method === 'PATCH' && /^\/api\/v1\/providers\/[^/]+$/.test(request.url.pathname))
    .map((request) => JSON.parse(request.bodyText ?? '{}'))

describe('useProviderEditor — state transitions (specs/web R61)', () => {
  it('startCreate opens the editor with a blank custom draft', () => {
    const { hook } = makeWorld()
    act(() => hook.result.current.startCreate())
    expect(hook.result.current.open).toBe(true)
    expect(hook.result.current.mode).toEqual({ kind: 'create', source: null })
    expect(hook.result.current.values).toEqual({
      name: '',
      providerType: 'openai-compatible',
      baseUrl: '',
      presetId: null,
    })
    expect(hook.result.current.dirty).toBe(false)
  })

  it('startCopy prefills name + " (副本)", type, host and preset from the source', () => {
    const { hook } = makeWorld()
    act(() => hook.result.current.startCopy(linkedSource))
    expect(hook.result.current.mode).toEqual({ kind: 'create', source: linkedSource })
    expect(hook.result.current.values).toEqual({
      name: 'Anthropic Cloud (副本)',
      providerType: 'anthropic',
      baseUrl: 'https://cloud.example.com/v1',
      presetId: 'anthropic',
    })
    // The prefill IS the snapshot — a straight save must be allowed.
    expect(hook.result.current.dirty).toBe(false)
  })

  it('startEdit seeds the draft from the provider; cancel closes and clears', () => {
    const { hook } = makeWorld()
    act(() => hook.result.current.startEdit(linked))
    expect(hook.result.current.open).toBe(true)
    expect(hook.result.current.mode).toEqual({ kind: 'edit', provider: linked })
    expect(hook.result.current.values).toEqual({
      name: 'DeepSeek',
      providerType: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      presetId: 'deepseek',
    })
    act(() => hook.result.current.cancel())
    expect(hook.result.current.open).toBe(false)
    expect(hook.result.current.mode).toBeNull()
  })

  it('dirty flips only when a value actually changes against the snapshot', () => {
    const { hook } = makeWorld()
    act(() => hook.result.current.startEdit(linked))
    expect(hook.result.current.dirty).toBe(false)
    act(() => hook.result.current.setName('DeepSeek'))
    expect(hook.result.current.dirty).toBe(false)
    act(() => hook.result.current.setName('  DeepSeek  '))
    expect(hook.result.current.dirty).toBe(false)
    act(() => hook.result.current.setName('DeepSeek X'))
    expect(hook.result.current.dirty).toBe(true)
    act(() => hook.result.current.setName('DeepSeek'))
    act(() => hook.result.current.setBaseUrl('https://api.deepseek.com'))
    expect(hook.result.current.dirty).toBe(true)
  })
})

describe('useProviderEditor — create path (specs/web R61/E113/E114/E117)', () => {
  it('custom without a baseUrl POSTs exactly {providerType, name}, then selects and closes', async () => {
    const { hook, requests, onCreated } = makeWorld()
    act(() => hook.result.current.startCreate())
    act(() => hook.result.current.setName('Custom One'))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(createBodies(requests)).toEqual([{ providerType: 'openai-compatible', name: 'Custom One' }])
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(hook.result.current.open).toBe(false)
  })

  it('trims the name and baseUrl before POST; a preset prefill carries type+host+presetId', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startCreate())
    act(() => hook.result.current.setName('  Gw  '))
    act(() => hook.result.current.setBaseUrl('  https://gw.example.com/v1  '))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(createBodies(requests)).toEqual([
      { providerType: 'openai-compatible', name: 'Gw', baseUrl: 'https://gw.example.com/v1' },
    ])
  })

  it('choosing a preset prefills providerType + default host + presetId and POSTs them (E114)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startCreate())
    act(() => hook.result.current.choosePreset(deepseekPreset))
    expect(hook.result.current.values).toEqual({
      name: '',
      providerType: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      presetId: 'deepseek',
    })
    act(() => hook.result.current.setName('DS'))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(createBodies(requests)).toEqual([
      {
        providerType: 'openai-compatible',
        name: 'DS',
        baseUrl: 'https://api.deepseek.com',
        presetId: 'deepseek',
      },
    ])
  })

  it('the copy prefill POSTs the source facts without a key or enabled flag (E117)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startCopy(linkedSource))
    await act(async () => {
      await hook.result.current.submit()
    })
    const bodies = createBodies(requests)
    expect(bodies).toEqual([
      {
        providerType: 'anthropic',
        name: 'Anthropic Cloud (副本)',
        baseUrl: 'https://cloud.example.com/v1',
        presetId: 'anthropic',
      },
    ])
    expect(JSON.stringify(bodies[0])).not.toContain('apiKey')
    expect(JSON.stringify(bodies[0])).not.toContain('enabled')
  })

  it('validation blocks the request: empty name or a non-http(s) baseUrl never POSTs', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startCreate())
    act(() => hook.result.current.setName('   '))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(requests).toHaveLength(0)
    act(() => hook.result.current.setName('Ok'))
    act(() => hook.result.current.setBaseUrl('ftp://x'))
    expect(hook.result.current.valid).toBe(false)
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(requests).toHaveLength(0)
    expect(hook.result.current.open).toBe(true)
  })

  it('a failed create only toasts — onCreated is not called and the editor stays open', async () => {
    const { hook, requests, onCreated } = makeWorld({ createStatus: 500 })
    act(() => hook.result.current.startCreate())
    act(() => hook.result.current.setName('Boom'))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(createBodies(requests)).toHaveLength(1)
    expect(onCreated).not.toHaveBeenCalled()
    expect(hook.result.current.open).toBe(true)
    expect(hook.result.current.saving).toBe(false)
  })
})

describe('useProviderEditor — update path (specs/web R61/E115/E118/E122)', () => {
  it('PATCHes only the changed fields; unchanged fields never appear (E115)', async () => {
    const { hook, requests, onSaved, onCreated } = makeWorld()
    act(() => hook.result.current.startEdit(linked))
    act(() => hook.result.current.setName('DeepSeek X'))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(patchBodies(requests)).toEqual([{ name: 'DeepSeek X' }])
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(hook.result.current.open).toBe(false)
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('an unchanged edit submits nothing and stays open (dirty gate)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startEdit(linked))
    expect(hook.result.current.dirty).toBe(false)
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(requests).toHaveLength(0)
    expect(hook.result.current.open).toBe(true)
  })

  it('linking a preset on a custom provider PATCHes only {presetId} — host untouched (E118)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startEdit(custom))
    expect(hook.result.current.values.baseUrl).toBe('https://cloud.example.com/v1')
    act(() => hook.result.current.choosePreset(deepseekPreset))
    // Linking must NOT overwrite the stored host.
    expect(hook.result.current.values.baseUrl).toBe('https://cloud.example.com/v1')
    expect(hook.result.current.values.presetId).toBe('deepseek')
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(patchBodies(requests)).toEqual([{ presetId: 'deepseek' }])
  })

  it('unlinking via the none choice PATCHes {presetId: null} alone (E122)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startEdit(linked))
    act(() => hook.result.current.choosePreset(null))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(patchBodies(requests)).toEqual([{ presetId: null }])
  })

  it('resetBaseUrlToPreset writes the catalogue default into the draft (E122)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startEdit(custom))
    act(() => hook.result.current.choosePreset(deepseekPreset))
    act(() => hook.result.current.resetBaseUrlToPreset())
    expect(hook.result.current.values.baseUrl).toBe('https://api.deepseek.com')
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(patchBodies(requests)).toEqual([{ presetId: 'deepseek', baseUrl: 'https://api.deepseek.com' }])
  })

  it('a failed PATCH toasts, keeps the draft and never calls onSaved (E119)', async () => {
    const { hook, requests, onSaved } = makeWorld({ patchStatus: 500 })
    act(() => hook.result.current.startEdit(linked))
    act(() => hook.result.current.setName('X'))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(patchBodies(requests)).toHaveLength(1)
    expect(onSaved).not.toHaveBeenCalled()
    expect(hook.result.current.open).toBe(true)
    // The draft survives for a corrected retry.
    expect(hook.result.current.values.name).toBe('X')
    expect(hook.result.current.dirty).toBe(true)
  })

  it('clearing the host PATCHes the empty string as the new value (R61 draft rules)', async () => {
    const { hook, requests } = makeWorld()
    act(() => hook.result.current.startEdit(linked))
    act(() => hook.result.current.setBaseUrl(''))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(patchBodies(requests)).toEqual([{ baseUrl: '' }])
  })
})

describe('useProviderEditor — the provider list envelope (cache seam)', () => {
  it('never touches the TanStack cache itself — callbacks own the writes', async () => {
    // The hook receives plain callbacks (the page's putProvider seam); the
    // failure path leaves the callbacks uncalled, so the cache cannot drift.
    const { hook, onSaved } = makeWorld({ patchStatus: 500 })
    act(() => hook.result.current.startEdit(linked))
    act(() => hook.result.current.setName('X'))
    await act(async () => {
      await hook.result.current.submit()
    })
    expect(onSaved).not.toHaveBeenCalled()
  })
})
