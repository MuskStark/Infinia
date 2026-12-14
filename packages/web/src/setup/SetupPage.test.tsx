/*
 * First-run setup acceptance (card F6.2), one example per required behaviour:
 * step 1 renders the three provider types, the existing list and the add
 * form; adding a provider creates it (recorded POST body) and tests it
 * successfully with the latency shown; picking an existing provider and
 * failing the test shows the provider's error; step 2 lists the provider's
 * models, lets the user sync (list is replaced, a dropped selection is
 * cleared) and pick a model; 上一步 returns with the selection kept;
 * step 3 reuses the SandboxPicker and 「开始使用」 PATCHes exactly
 * { chat: { defaultModelId, defaultSandbox } } and navigates home — through
 * the F6.1 redirect, proving the wizard releases the gate.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { installMenuDomStubs } from '../chat/header/harness.js'
import { renderChatRoute, jsonResponse, type FetchHandler, type RecordedRequest } from '../test/chatHarness.js'
import { setStartupVerdict } from '../startup/verdict.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

beforeEach(() => {
  setStartupVerdict('pending')
})

afterEach(cleanup)

const EXISTING_PROVIDER: Provider = {
  id: 'p_test1',
  providerType: 'openai-compatible',
  name: '自建网关',
  baseUrl: 'https://api.example.com/v1',
  hasApiKey: true,
}

const MODEL_A: Model = { id: 'm-a', providerId: 'p_test1', label: '模型 A', contextWindow: 128000, maxOutput: 4096 }
const MODEL_B: Model = { id: 'm-b', providerId: 'p_test1', label: '模型 B', contextWindow: 32000, maxOutput: 2048 }
const MODEL_SYNCED: Model = { id: 'm-sync', providerId: 'p_test1', label: '模型 S', contextWindow: 64000, maxOutput: 4096 }

const SETTINGS = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {},
  system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
}

interface SetupWorld {
  providers?: Provider[]
  models?: Model[]
  syncedModels?: Model[]
  /** The upstream sync answers 502; the step falls back to the stored list. */
  syncFails?: boolean
  testOk?: boolean
}

function setupWorld(world: SetupWorld = {}): FetchHandler {
  const options = { testOk: true, ...world }
  return (request) => {
    const path = request.url.pathname
    if (path === '/api/v1/providers' && request.method === 'GET') {
      return jsonResponse(200, { items: options.providers ?? [], nextCursor: null })
    }
    if (path === '/api/v1/providers' && request.method === 'POST') {
      const body = JSON.parse(request.bodyText ?? '{}') as {
        providerType: string
        name: string
        baseUrl?: string
        apiKey?: string
      }
      const created: Provider = {
        id: 'p_new1',
        providerType: 'openai-compatible',
        name: body.name,
        ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl } : {}),
        hasApiKey: body.apiKey !== undefined,
      }
      return jsonResponse(201, created)
    }
    const testMatch = /^\/api\/v1\/providers\/(p_[^/]+)\/test$/.exec(path)
    if (testMatch !== null && request.method === 'POST') {
      return options.testOk
        ? jsonResponse(200, { ok: true, latencyMs: 240 })
        : jsonResponse(200, { ok: false, error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'invalid api key' } })
    }
    const modelsMatch = /^\/api\/v1\/providers\/(p_[^/]+)\/models$/.exec(path)
    if (modelsMatch !== null && request.method === 'GET') {
      return jsonResponse(200, { items: options.models ?? [], nextCursor: null })
    }
    if (/^\/api\/v1\/providers\/(p_[^/]+)\/models\/sync$/.exec(path) !== null && request.method === 'POST') {
      return options.syncFails === true
        ? jsonResponse(502, { error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'model listing failed: bad key' } })
        : jsonResponse(200, { items: options.syncedModels ?? [], nextCursor: null })
    }
    if (path === '/api/v1/settings') return jsonResponse(200, SETTINGS)
    if (path === '/api/v1/sessions' && request.method === 'GET') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

function requestsTo(records: RecordedRequest[], method: string, path: RegExp): RecordedRequest[] {
  return records.filter((record) => record.method === method && path.test(record.url.pathname))
}

/** Selects the seeded existing provider by clicking its radio. */
function pickExistingProvider(): void {
  fireEvent.click(screen.getByLabelText(/自建网关/))
}

async function openSandboxMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '沙箱级别' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

describe('SetupPage', () => {
  it('renders step 1: three provider types, the existing list and the add form', async () => {
    const harness = renderChatRoute('/setup', { handler: setupWorld({ providers: [EXISTING_PROVIDER] }) })

    expect(await screen.findByRole('heading', { name: '欢迎使用 Infinia' })).toBeTruthy()
    // The existing list loads asynchronously — wait for the seeded row.
    expect(await screen.findByText('自建网关')).toBeTruthy()
    expect(screen.getByText('提供商类型')).toBeTruthy()
    expect(screen.getByLabelText(/OpenAI 兼容/)).toBeTruthy()
    expect(screen.getByLabelText(/Anthropic/)).toBeTruthy()
    expect(screen.getByLabelText(/Gemini/)).toBeTruthy()
    expect(screen.getByLabelText(/自建网关/)).toBeTruthy()
    expect(screen.getByLabelText('名称')).toBeTruthy()
    expect(screen.getByLabelText('接口地址')).toBeTruthy()
    expect(screen.getByLabelText('密钥')).toBeTruthy()
    expect(screen.getByText('测试连接')).toBeTruthy()
    // Nothing settles the provider yet, so 下一步 stays disabled.
    const next = screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    expect(requestsTo(harness.requests, 'GET', /\/api\/v1\/providers$/).length).toBe(1)
    harness.unmount()
  })

  it('adds a provider, tests it successfully (POST body recorded) and moves to models', async () => {
    const harness = renderChatRoute('/setup', {
      handler: setupWorld({ models: [MODEL_A, MODEL_B], syncedModels: [MODEL_A, MODEL_B] }),
    })
    // This world has no existing provider — wait for the section heading.
    await screen.findByText('已有提供商')

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'DeepSeek 官方' } })
    fireEvent.change(screen.getByLabelText('接口地址'), { target: { value: 'https://api.deepseek.com/v1' } })
    fireEvent.change(screen.getByLabelText('密钥'), { target: { value: 'sk-secret' } })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))

    expect(await screen.findByText('连接成功，延迟 240 毫秒')).toBeTruthy()
    const providerCalls = requestsTo(harness.requests, 'POST', /\/api\/v1\/providers/)
    expect(providerCalls.length).toBe(2)
    const createCall = providerCalls[0]
    const testCall = providerCalls[1]
    if (createCall === undefined || testCall === undefined) throw new Error('expected create + test calls')
    expect(createCall.url.pathname).toBe('/api/v1/providers')
    expect(createCall.bodyText).toBe(
      JSON.stringify({
        providerType: 'openai-compatible',
        name: 'DeepSeek 官方',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-secret',
      }),
    )
    expect(testCall.url.pathname).toBe('/api/v1/providers/p_new1/test')

    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(await screen.findByRole('heading', { name: '选择默认模型' })).toBeTruthy()
    expect(await screen.findByText('模型 A')).toBeTruthy()
    expect(screen.getByText('模型 B')).toBeTruthy()
    harness.unmount()
  })

  it('shows the provider error when testing an existing provider fails', async () => {
    const harness = renderChatRoute('/setup', {
      handler: setupWorld({ providers: [EXISTING_PROVIDER], testOk: false }),
    })
    await screen.findByText('自建网关')

    pickExistingProvider()
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText('连接失败：invalid api key')).toBeTruthy()
    expect(requestsTo(harness.requests, 'POST', /\/api\/v1\/providers\/p_test1\/test$/).length).toBe(1)
    harness.unmount()
  })

  it('syncs the model catalogue, clears a dropped selection, and moves on with a picked model', async () => {
    const harness = renderChatRoute('/setup', {
      handler: setupWorld({
        providers: [EXISTING_PROVIDER],
        models: [MODEL_A, MODEL_B],
        syncedModels: [MODEL_SYNCED],
      }),
    })
    await screen.findByText('自建网关')

    pickExistingProvider()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    // Entering the step pulls the provider's own catalogue from the
    // upstream; the generic pre-sync list (模型 A) is never offered.
    expect(await screen.findByText('模型 S')).toBeTruthy()
    expect(screen.queryByText('模型 A')).toBeNull()
    expect(requestsTo(harness.requests, 'POST', /\/api\/v1\/providers\/p_test1\/models\/sync$/).length).toBe(1)
    await waitFor(() => {
      const next = screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement
      expect(next.disabled).toBe(true)
    })

    fireEvent.click(screen.getByLabelText(/模型 S/))
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(await screen.findByRole('heading', { name: '选择默认沙箱级别' })).toBeTruthy()
    harness.unmount()
  })

  it('falls back to the stored list with a visible reason when the automatic sync fails', async () => {
    const harness = renderChatRoute('/setup', {
      handler: setupWorld({ providers: [EXISTING_PROVIDER], models: [MODEL_A], syncedModels: [], syncFails: true }),
    })
    await screen.findByText('自建网关')
    pickExistingProvider()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(await screen.findByText('模型 A')).toBeTruthy()
    const failed = await screen.findByText(/model listing failed: bad key/)
    expect(failed.getAttribute('data-part')).toBe('setup-models-sync-failed')
    harness.unmount()
  })

  it('returns to step 1 with the selection kept, then forward again', async () => {
    const harness = renderChatRoute('/setup', {
      handler: setupWorld({ providers: [EXISTING_PROVIDER], models: [MODEL_A], syncedModels: [MODEL_A] }),
    })
    await screen.findByText('自建网关')

    pickExistingProvider()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    await screen.findByRole('heading', { name: '选择默认模型' })

    fireEvent.click(screen.getByRole('button', { name: '上一步' }))
    expect(await screen.findByText('自建网关')).toBeTruthy()
    expect((screen.getByLabelText(/自建网关/) as HTMLInputElement).checked).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(await screen.findByRole('heading', { name: '选择默认模型' })).toBeTruthy()
    harness.unmount()
  })

  it('finishes with the SandboxPicker and PATCHes exactly the chat defaults, then navigates home', async () => {
    // The gate still says setup is pending — finishing must release it,
    // otherwise the root beforeLoad would bounce the home navigation back.
    setStartupVerdict('needs-setup')
    const harness = renderChatRoute('/setup', {
      handler: setupWorld({ providers: [EXISTING_PROVIDER], models: [MODEL_A], syncedModels: [MODEL_A] }),
    })
    await screen.findByText('自建网关')

    pickExistingProvider()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    await screen.findByText('模型 A')
    fireEvent.click(screen.getByLabelText(/模型 A/))
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    expect(await screen.findByRole('heading', { name: '选择默认沙箱级别' })).toBeTruthy()
    await openSandboxMenu()
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitemradio', { name: '只读' }))
    // The picker pill and the step's value read-out both say 只读 now.
    const valueReadout = document.querySelector('[data-part="setup-sandbox-value"]')
    expect(valueReadout?.textContent).toBe('只读')

    fireEvent.click(screen.getByRole('button', { name: '开始使用' }))
    // The PATCH is issued by an async mutation — wait for it to be recorded.
    const patch = await waitFor(() => {
      const calls = requestsTo(harness.requests, 'PATCH', /\/api\/v1\/settings$/)
      expect(calls.length).toBe(1)
      return calls[0]
    })
    if (patch === undefined) throw new Error('expected a PATCH call')
    expect(patch.bodyText).toBe(JSON.stringify({ chat: { defaultModelId: 'm-a', defaultSandbox: 'read-only' } }))
    expect(await screen.findByRole('heading', { name: '新会话' })).toBeTruthy()
    harness.unmount()
  })
})
