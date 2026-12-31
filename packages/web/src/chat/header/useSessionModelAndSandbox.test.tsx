/*
 * useSessionModelAndSandbox · changeSubagentModel acceptance (specs/web
 * R169 ②, specs/session R27), mounted through SessionControls like
 * SessionControls.test.tsx: pinning a model PATCHes {subagentModel:"m-c"}
 * and flips the pill optimistically, 跟随默认 PATCHes {subagentModel:null}
 * only while a model is pinned (an already-following session sends no
 * request), a failure rolls the pill back with a toast, and the pill
 * freezes while a PATCH is in flight. The follow entry's second line reads
 * the global `ext.models.subagentModelId` role (specs/settings R44).
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Model, Session } from '@infinia/v2-protocol'

// The economy tooltip assertions read the help content directly: Cherry's
// real Tooltip opens on hover/`:focus-visible`, which jsdom cannot produce,
// so the test swaps it for a passthrough rendering the content inline —
// ToastHost/useToast/DialogHost stay the real implementations.
vi.mock('@infinia/v2-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@infinia/v2-ui')>()
  const TooltipPassthrough = ({ content, children }: { content: ReactNode; children: ReactNode }) => (
    <>
      {children}
      <div data-part="economy-toggle-tooltip">{content}</div>
    </>
  )
  return { ...actual, Tooltip: TooltipPassthrough }
})

import { initI18n } from '../../i18n/index.js'
import type { FetchHandler, RecordedRequest } from '../../test/chatHarness.js'
import { jsonResponse } from '../../test/chatHarness.js'
import { hangingJsonResponse, installMenuDomStubs, renderWithHeaderProviders } from './harness.js'
import { SessionControls } from './SessionControls.js'

const PROVIDERS = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true },
] as const

const MODELS: Model[] = [
  { id: 'm-a', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-c', providerId: 'p_openai', label: 'GPT-5 Mini', contextWindow: 128000, maxOutput: 16384 },
]

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 's_1',
    title: '示例会话',
    model: 'm-a',
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
    // specs/projects R3 (card P1): the fixture session carries no project.
    projectId: null,
    ...overrides,
  }
}

// specs/settings R44: the global 子代理模型 role is set to m-c, so the
// follow entry's second line names its label.
const SETTINGS = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: 'm-a', defaultSandbox: 'workspace-write' },
  client: {},
  'ext.models': { quickModelId: null, translateModelId: null, subagentModelId: 'm-c' },
  system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
} as const

/** A mutable session world: PATCH echoes, GET always serves current truth. */
function sessionWorld(session: Session): FetchHandler {
  let current = session
  return (request) => {
    const path = request.url.pathname
    if (path === '/api/v1/settings') return jsonResponse(200, SETTINGS)
    if (path === '/api/v1/models') return jsonResponse(200, { items: MODELS, nextCursor: null })
    if (path === '/api/v1/providers') return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
    if (path === '/api/v1/sessions/s_1') {
      if (request.method === 'GET') return jsonResponse(200, current)
      if (request.method === 'PATCH') {
        const patch = JSON.parse(request.bodyText ?? '{}') as {
          subagentModel?: string | null
          model?: string | null
          sandbox?: Session['sandbox']
          reasoningEffort?: Session['reasoningEffort']
          mode?: Session['mode']
        }
        current = {
          ...current,
          ...(patch.subagentModel !== undefined ? { subagentModel: patch.subagentModel } : {}),
          ...(patch.model !== undefined ? { model: patch.model } : {}),
          ...(patch.sandbox !== undefined ? { sandbox: patch.sandbox } : {}),
          ...(patch.reasoningEffort !== undefined ? { reasoningEffort: patch.reasoningEffort } : {}),
          ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        }
        return jsonResponse(200, current)
      }
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

const pill = (): HTMLElement => screen.getByRole('button', { name: '子代理模型' })

async function openPanel(): Promise<void> {
  fireEvent.click(pill())
  await screen.findByRole('dialog')
}

const subagentPatches = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((entry) => entry.method === 'PATCH' && entry.url.pathname === '/api/v1/sessions/s_1')

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

describe('useSessionModelAndSandbox · changeSubagentModel (specs/web R169 ②)', () => {
  it('renders the muted pill while following and names the global role model in the follow entry', async () => {
    const world = sessionWorld(makeSession({ subagentModel: null }))
    const { requests } = renderWithHeaderProviders(<SessionControls sessionId="s_1" />, world)
    await screen.findByText('GPT-5 | OpenAI')
    expect(pill().textContent).toBe('子代理模型')
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.textContent).toContain('跟随默认')
    expect(follow?.textContent).toContain('GPT-5 Mini')
    // The role rides the settings fetch the hook already makes — one GET.
    expect(requests.filter((entry) => entry.url.pathname === '/api/v1/settings')).toHaveLength(1)
  })

  it('pins a model with PATCH {"subagentModel":"m-c"} and flips the pill optimistically (E291)', async () => {
    const world = sessionWorld(makeSession({ subagentModel: null }))
    const patch = hangingJsonResponse(200)
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    const { requests } = renderWithHeaderProviders(<SessionControls sessionId="s_1" />, handler)
    await screen.findByText('子代理模型')
    await openPanel()
    fireEvent.click(document.querySelector('[data-part="model-picker-option"][data-model-id="m-c"]') as HTMLElement)
    await waitFor(() => {
      const patches = subagentPatches(requests)
      expect(patches).toHaveLength(1)
      expect(patches[0]?.bodyText).toBe(JSON.stringify({ subagentModel: 'm-c' }))
    })
    // The PATCH is still in flight, yet the pill already shows the new model.
    expect(pill().textContent).toBe('GPT-5 Mini')
    // While that PATCH is in flight the pill is disabled (R169 ②).
    expect(pill().getAttribute('disabled')).not.toBeNull()
    patch.complete(makeSession({ subagentModel: 'm-c' }))
    await waitFor(() => expect(pill().getAttribute('disabled')).toBeNull())
  })

  it('PATCHes {"subagentModel":null} when 跟随默认 is chosen while pinned (E291)', async () => {
    const world = sessionWorld(makeSession({ subagentModel: 'm-c' }))
    const { requests } = renderWithHeaderProviders(<SessionControls sessionId="s_1" />, world)
    await screen.findByText('GPT-5 Mini')
    await openPanel()
    fireEvent.click(document.querySelector('[data-part="model-picker-follow"] [role="option"]') as HTMLElement)
    await waitFor(() => {
      const patches = subagentPatches(requests)
      expect(patches).toHaveLength(1)
      expect(patches[0]?.bodyText).toBe(JSON.stringify({ subagentModel: null }))
    })
    await screen.findByText('子代理模型')
  })

  it('sends no request when 跟随默认 is chosen while already following (E291)', async () => {
    const world = sessionWorld(makeSession({ subagentModel: null }))
    const { requests } = renderWithHeaderProviders(<SessionControls sessionId="s_1" />, world)
    await screen.findByText('GPT-5 | OpenAI')
    await openPanel()
    expect(document.querySelector('[data-part="model-picker-follow"]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-part="model-picker-follow"] [role="option"]') as HTMLElement)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(subagentPatches(requests)).toHaveLength(0)
    expect(requests.filter((entry) => entry.method === 'PATCH')).toHaveLength(0)
    expect(pill().textContent).toBe('子代理模型')
  })

  it('rolls a failed pin back to the muted pill and toasts', async () => {
    const world = sessionWorld(makeSession({ subagentModel: null }))
    const patch = hangingJsonResponse(500)
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    renderWithHeaderProviders(<SessionControls sessionId="s_1" />, handler)
    await screen.findByText('子代理模型')
    await openPanel()
    fireEvent.click(document.querySelector('[data-part="model-picker-option"][data-model-id="m-c"]') as HTMLElement)
    await waitFor(() => expect(pill().textContent).toBe('GPT-5 Mini'))
    patch.complete({ error: { code: 'SESSION_NOT_FOUND', message: 'gone' } })
    await screen.findByText('子代理模型')
    expect(screen.getByText('子代理模型修改失败，请重试。')).toBeTruthy()
  })
})

// specs/economy R2/R7/R10 (E8, E9, E10): the 经济模式 toggle rides the same
// session PATCH flow after the subagent pill; the tooltip's auto-model line
// and the subagent pill's follow row read the same economy order the
// subagents will use (local models only when the settings switch lets them
// in), and an explicit global role silences both.
describe('useSessionModelAndSandbox · economy (specs/economy R2/R7/R10)', () => {
  // An api-priced provider decides the cheapest model by saved price; a
  // loopback provider adds the free local model R10 gates on its switch.
  const ECONOMY_PROVIDERS = [
    {
      id: 'p_api',
      providerType: 'openai-compatible',
      name: 'OpenAI',
      hasApiKey: true,
      billingMode: 'api',
      currency: 'USD',
    },
    {
      id: 'p_local',
      providerType: 'openai-compatible',
      name: '本地',
      hasApiKey: true,
      baseUrl: 'http://127.0.0.1:11434/v1',
    },
  ] as const

  const ECONOMY_MODELS: Model[] = [
    { id: 'm-a', providerId: 'p_api', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384, pricing: { input: 10, output: 10 } },
    { id: 'm-c', providerId: 'p_api', label: 'GPT-5 Mini', contextWindow: 128000, maxOutput: 16384, pricing: { input: 0.1, output: 0.2 } },
    { id: 'm-local', providerId: 'p_local', label: '本地小模型', contextWindow: 128000, maxOutput: 16384 },
  ]

  const economySettings = (overrides: { subagentModelId?: string | null; economyLocalModels?: boolean } = {}) => ({
    appearance: { theme: 'light', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: 'm-a', defaultSandbox: 'workspace-write' },
    client: {},
    'ext.models': {
      quickModelId: null,
      translateModelId: null,
      subagentModelId: overrides.subagentModelId ?? null,
      economyLocalModels: overrides.economyLocalModels ?? false,
    },
    system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
  })

  /** A mutable economy world: PATCH echoes, GET always serves current truth. */
  function economyWorld(
    session: Session,
    settings: ReturnType<typeof economySettings> = economySettings(),
  ): FetchHandler {
    let current = session
    return (request) => {
      const path = request.url.pathname
      if (path === '/api/v1/settings') return jsonResponse(200, settings)
      if (path === '/api/v1/models') return jsonResponse(200, { items: ECONOMY_MODELS, nextCursor: null })
      if (path === '/api/v1/providers') return jsonResponse(200, { items: ECONOMY_PROVIDERS, nextCursor: null })
      if (path === '/api/v1/sessions/s_1') {
        if (request.method === 'GET') return jsonResponse(200, current)
        if (request.method === 'PATCH') {
          const patch = JSON.parse(request.bodyText ?? '{}') as { economy?: boolean }
          current = { ...current, ...(patch.economy !== undefined ? { economy: patch.economy } : {}) }
          return jsonResponse(200, current)
        }
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
  }

  const toggle = (): HTMLElement => screen.getByRole('button', { name: '经济模式' })

  it('renders the toggle after the subagent pill, off by default, and PATCHes {"economy":true} on click (E8)', async () => {
    const { requests } = renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(makeSession({ model: 'm-a' })),
    )
    await screen.findByText('GPT-5 | OpenAI')
    // R2: the toggle renders inline AFTER the 子代理模型 pill.
    expect(pill().compareDocumentPosition(toggle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle())
    await waitFor(() => {
      const patches = requests.filter((entry) => entry.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(patches[0]?.url.pathname).toBe('/api/v1/sessions/s_1')
      expect(patches[0]?.bodyText).toBe(JSON.stringify({ economy: true }))
    })
    // The optimistic press shows while the PATCH is in flight…
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    // …and the success fold keeps it pressed.
    await waitFor(() => expect(toggle().getAttribute('disabled')).toBeNull())
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
  })

  it('shows an economy session with the toggle pressed and PATCHes {"economy":false} on click', async () => {
    const { requests } = renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(makeSession({ model: 'm-a', economy: true })),
    )
    await screen.findByText('GPT-5 | OpenAI')
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle())
    await waitFor(() => {
      const patches = requests.filter((entry) => entry.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(patches[0]?.bodyText).toBe(JSON.stringify({ economy: false }))
    })
    await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('false'))
  })

  it('rolls a failed economy PATCH back to off and toasts (E8)', async () => {
    const patch = hangingJsonResponse(500)
    const world = economyWorld(makeSession({ model: 'm-a' }))
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    renderWithHeaderProviders(<SessionControls sessionId="s_1" />, handler)
    await screen.findByText('GPT-5 | OpenAI')
    fireEvent.click(toggle())
    await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('true'))
    patch.complete({ error: { code: 'SESSION_NOT_FOUND', message: 'gone' } })
    await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('false'))
    expect(screen.getByText('经济模式修改失败，请重试。')).toBeTruthy()
  })

  it('disables the toggle while a PATCH is in flight and sends no second request (E8)', async () => {
    const patch = hangingJsonResponse(200)
    const world = economyWorld(makeSession({ model: 'm-a' }))
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    const { requests } = renderWithHeaderProviders(<SessionControls sessionId="s_1" />, handler)
    await screen.findByText('GPT-5 | OpenAI')
    fireEvent.click(toggle())
    await waitFor(() => expect(toggle().getAttribute('disabled')).not.toBeNull())
    fireEvent.click(toggle())
    fireEvent.click(toggle())
    expect(requests.filter((entry) => entry.method === 'PATCH')).toHaveLength(1)
    patch.complete(makeSession({ model: 'm-a', economy: true }))
    await waitFor(() => expect(toggle().getAttribute('disabled')).toBeNull())
  })

  it('keeps the auto-model line out of the tooltip while a global role is pinned (E8, explicit first)', async () => {
    renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(
        makeSession({ model: 'm-a', economy: true }),
        economySettings({ subagentModelId: 'm-c' }),
      ),
    )
    await screen.findByText('GPT-5 | OpenAI')
    expect(screen.queryByText(/子代理将自动使用/)).toBeNull()
  })

  it('names the cheapest model in the tooltip while on with nothing pinned (E8)', async () => {
    renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(makeSession({ model: 'm-a', economy: true })),
    )
    await screen.findByText('GPT-5 | OpenAI')
    // m-c (0.1 + 0.2 USD) beats m-a (20 USD); the loopback local model stays
    // out while the R10 switch is off.
    expect(screen.getByText('子代理将自动使用：GPT-5 Mini')).toBeTruthy()
  })

  it('lets the loopback model win once the settings switch includes locals (E10, R10)', async () => {
    renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(makeSession({ model: 'm-a', economy: true }), economySettings({ economyLocalModels: true })),
    )
    await screen.findByText('GPT-5 | OpenAI')
    expect(await screen.findByText('子代理将自动使用：本地小模型')).toBeTruthy()
  })

  it('turns the subagent pill follow row into the economy auto row while on (E9)', async () => {
    renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(makeSession({ model: 'm-a', economy: true })),
    )
    await screen.findByText('GPT-5 | OpenAI')
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.textContent).toContain('经济模式 · 自动：GPT-5 Mini')
    expect(follow?.textContent).not.toContain('使用当前会话模型')
  })

  it('keeps 使用当前会话模型 in the follow row while economy is off (E9)', async () => {
    renderWithHeaderProviders(
      <SessionControls sessionId="s_1" />,
      economyWorld(makeSession({ model: 'm-a' })),
    )
    await screen.findByText('GPT-5 | OpenAI')
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.textContent).toContain('使用当前会话模型')
    expect(follow?.textContent).not.toContain('经济模式 · 自动')
  })
})
