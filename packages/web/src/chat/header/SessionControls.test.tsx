/*
 * SessionControls / useSessionModelAndSandbox acceptance (card F2.12): the
 * composite reads the session, catalogs and settings, switching the model
 * applies optimistically and PATCHes {model} (rolling back with an error
 * toast on failure), and the confirmed 完全访问 escalation PATCHes
 * {sandbox, confirm:true} while a 403 FORBIDDEN_SANDBOX_ESCALATION reverts
 * the level and toasts. Every server answer comes from a fake fetch.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Model, Session } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import type { FetchHandler, RecordedRequest } from '../../test/chatHarness.js'
import { jsonResponse } from '../../test/chatHarness.js'
import { hangingJsonResponse, installMenuDomStubs, renderWithHeaderProviders } from './harness.js'
import { SessionControls } from './SessionControls.js'

const PROVIDERS = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true },
] as const

const PAGE_ONE = [
  { id: 'gpt-5', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
] as const

const PAGE_TWO = [
  { id: 'o4-mini', providerId: 'p_openai', label: 'o4-mini', contextWindow: 128000, maxOutput: 16384 },
] as const

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 's_1',
    title: '示例会话',
    model: null,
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

const SETTINGS = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: 'gpt-5', defaultSandbox: 'workspace-write' },
  client: {},
  system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
} as const

interface WorldOptions {
  session: Session
  /** First page answers with nextCursor 'c2', the second page ends the list. */
  paginatedModels?: boolean
  /** Replaces the default catalog with a single-page list. */
  models?: readonly Model[]
}

/** A mutable session world: PATCH echoes, GET always serves current truth. */
function sessionWorld({ session, paginatedModels = false, models }: WorldOptions): FetchHandler {
  let current = session
  return (request) => {
    const path = request.url.pathname
    if (path === '/api/v1/settings') return jsonResponse(200, SETTINGS)
    if (path === '/api/v1/models') {
      if (models !== undefined) return jsonResponse(200, { items: models, nextCursor: null })
      const secondPage = paginatedModels && request.url.searchParams.get('cursor') !== null
      return jsonResponse(200, {
        items: secondPage ? PAGE_TWO : PAGE_ONE,
        nextCursor: secondPage || !paginatedModels ? null : 'c2',
      })
    }
    if (path === '/api/v1/providers') return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
    if (path === '/api/v1/sessions/s_1') {
      if (request.method === 'GET') return jsonResponse(200, current)
      if (request.method === 'PATCH') {
        const patch = JSON.parse(request.bodyText ?? '{}') as {
          model?: string | null
          sandbox?: Session['sandbox']
          reasoningEffort?: Session['reasoningEffort']
          mode?: Session['mode']
        }
        current = {
          ...current,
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

function renderControls(handler: FetchHandler): { requests: RecordedRequest[] } {
  return renderWithHeaderProviders(<SessionControls sessionId="s_1" />, handler)
}

// Card U-E: the model picker is Cherry's searchable panel in a popover now —
// it opens on click and renders a dialog, not the old radio menu.
async function openModelMenu(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
  await screen.findByRole('dialog')
}

/** The panel option row of one model id (card U-E); null while hidden. */
function rowOf(modelId: string): HTMLElement | null {
  return document.querySelector(`[data-part="model-picker-option"][data-model-id="${modelId}"]`)
}

async function openSandboxMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '沙箱级别' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

async function openReasoningMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '思考强度' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

describe('SessionControls', () => {
  it('renders both pickers; the model pill shows 跟随默认 while session.model is null', async () => {
    const world = sessionWorld({ session: makeSession() })
    renderControls(world)
    await screen.findByText('跟随默认（GPT-5）')
    expect(screen.getByRole('button', { name: '沙箱级别' }).getAttribute('data-value')).toBe('workspace-write')
    expect(screen.getByText('工作区可写')).toBeTruthy()
  })

  it('applies a model switch immediately and PATCHes {model}', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'o4-mini' }) })
    const patch = hangingJsonResponse(200)
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    const { requests } = renderControls(handler)
    // The session's model is not in the catalog page, so the pill falls back
    // to the bare id — the `model | provider` suffix needs a resolvable model.
    await screen.findByText('o4-mini')
    await openModelMenu()
    // The default model's row carries the 默认 marker (picker-marker pill).
    fireEvent.click(rowOf('gpt-5') as HTMLElement)
    // The PATCH is in flight, yet the pill already shows the new model
    // (card U-B: `model | provider`).
    await waitFor(() => expect(requests.some((entry) => entry.method === 'PATCH')).toBe(true))
    expect(screen.getByText('GPT-5 | OpenAI')).toBeTruthy()
    const patchRequest = requests.find((entry) => entry.method === 'PATCH')
    expect(patchRequest?.bodyText).toBe(JSON.stringify({ model: 'gpt-5' }))
    patch.complete(makeSession({ model: 'gpt-5' }))
  })

  it('rolls a failed model switch back and toasts', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'o4-mini' }) })
    const patch = hangingJsonResponse(500)
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    renderControls(handler)
    // The session's model is not in the catalog: the pill shows the bare id.
    await screen.findByText('o4-mini')
    await openModelMenu()
    fireEvent.click(rowOf('gpt-5') as HTMLElement)
    // The pill flips before any server answer arrives (the PATCH still hangs).
    await waitFor(() => expect(screen.getByText('GPT-5 | OpenAI')).toBeTruthy())
    patch.complete({ error: { code: 'SESSION_NOT_FOUND', message: 'gone' } })
    // The cache rolled back to the previous model and the error toast shows.
    await screen.findByText('o4-mini')
    expect(screen.getByText('模型切换失败，请重试。')).toBeTruthy()
  })

  // Card V-F (audit's 10th known gap): the follow-default row clears the
  // override — the header PATCHes {model: null} and the pill reads 跟随默认
  // optimistically; a failure rolls the pinned model back.
  it('the follow-default row PATCHes {model: null} and shows 跟随默认 optimistically', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'o4-mini' }) })
    const patch = hangingJsonResponse(200)
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    const { requests } = renderControls(handler)
    await screen.findByText('o4-mini')
    await openModelMenu()
    fireEvent.click(document.querySelector('[data-part="model-picker-follow"] [data-part="model-picker-option"]') as HTMLElement)
    await waitFor(() => expect(requests.some((entry) => entry.method === 'PATCH')).toBe(true))
    expect(screen.getByText('跟随默认（GPT-5）')).toBeTruthy()
    const patchRequest = requests.find((entry) => entry.method === 'PATCH')
    expect(patchRequest?.bodyText).toBe(JSON.stringify({ model: null }))
    patch.complete(makeSession({ model: null }))
    await screen.findByText('跟随默认（GPT-5）')
  })

  it('rolls a failed follow-default click back to the pinned model', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'o4-mini' }) })
    const patch = hangingJsonResponse(500)
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') return patch.response
      return world(request)
    }
    renderControls(handler)
    await screen.findByText('o4-mini')
    await openModelMenu()
    fireEvent.click(document.querySelector('[data-part="model-picker-follow"] [data-part="model-picker-option"]') as HTMLElement)
    await waitFor(() => expect(screen.getByText('跟随默认（GPT-5）')).toBeTruthy())
    patch.complete({ error: { code: 'SESSION_NOT_FOUND', message: 'gone' } })
    await screen.findByText('o4-mini')
    expect(screen.getByText('模型切换失败，请重试。')).toBeTruthy()
  })

  it('PATCHes {sandbox, confirm:true} after the full-access confirmation', async () => {
    const world = sessionWorld({ session: makeSession() })
    const { requests } = renderControls(world)
    await screen.findByText('工作区可写')
    await openSandboxMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '完全访问' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '确认切换' }))
    await screen.findByText('完全访问')
    const patch = requests.find((entry) => entry.method === 'PATCH')
    expect(patch?.bodyText).toBe(JSON.stringify({ sandbox: 'full-access', confirm: true }))
  })

  it('reverts the sandbox on 403 FORBIDDEN_SANDBOX_ESCALATION and toasts', async () => {
    const world = sessionWorld({ session: makeSession() })
    let rejected = false
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') {
        rejected = true
        return jsonResponse(403, { error: { code: 'FORBIDDEN_SANDBOX_ESCALATION', message: 'confirm required' } })
      }
      return world(request)
    }
    renderControls(handler)
    await screen.findByText('工作区可写')
    await openSandboxMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '完全访问' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '确认切换' }))
    await waitFor(() => expect(rejected).toBe(true))
    // The optimistic level shows briefly, then the 403 rolls it back.
    await screen.findByText('工作区可写')
    expect(screen.getByText('切换到完全访问需要先确认。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '沙箱级别' }).getAttribute('data-value')).toBe('workspace-write')
  })

  it('loads the model catalog across cursor pages', async () => {
    const world = sessionWorld({ session: makeSession(), paginatedModels: true })
    renderControls(world)
    await screen.findByText('跟随默认（GPT-5）')
    await openModelMenu()
    // Page two arrives via the cursor loop; the open panel fills in.
    await waitFor(() => expect(rowOf('o4-mini')).not.toBeNull())
    expect(rowOf('gpt-5')).not.toBeNull()
  })

  it('groups one provider\'s three single-page models under one label', async () => {
    const models: Model[] = [
      { id: 'm-alpha', providerId: 'p_openai', label: '模型甲', contextWindow: 128000, maxOutput: 16384 },
      { id: 'm-beta', providerId: 'p_openai', label: '模型乙', contextWindow: 128000, maxOutput: 16384 },
      { id: 'm-gamma', providerId: 'p_openai', label: '模型丙', contextWindow: 128000, maxOutput: 16384 },
    ]
    const world = sessionWorld({ session: makeSession(), models })
    const { requests } = renderControls(world)
    // defaultModelId gpt-5 is not in the catalog, so the label falls back to the id.
    await screen.findByText('跟随默认（gpt-5）')
    await openModelMenu()
    // Exactly one provider group, labeled with the provider's name.
    const groups = document.querySelectorAll('[data-part="model-picker-group"]')
    expect(groups).toHaveLength(1)
    expect(groups[0]?.getAttribute('data-provider')).toBe('p_openai')
    expect(screen.getByText('OpenAI')).toBeTruthy()
    // The follow-default row heads the panel (card U-E: no pinned current
    // row any more — the follow entry is model-picker-follow) plus all three
    // model rows are present.
    expect(document.querySelector('[data-part="model-picker-follow"]')).toBeTruthy()
    for (const id of ['m-alpha', 'm-beta', 'm-gamma']) {
      expect(rowOf(id)).not.toBeNull()
    }
    // One page: exactly one models fetch and no cursor follow-up.
    expect(requests.filter((entry) => entry.url.pathname === '/api/v1/models')).toHaveLength(1)
  })

  it('shows the thinking pill at 跟随提供商 while reasoningEffort is unset (specs/web R9)', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'gpt-5' }) })
    renderControls(world)
    await screen.findByText('GPT-5 | OpenAI')
    expect(screen.getByRole('button', { name: '思考强度' }).textContent).toBe('跟随提供商')
  })

  it('PATCHes {reasoningEffort:"low"} when 低 is chosen', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'gpt-5' }) })
    const { requests } = renderControls(world)
    await screen.findByText('GPT-5 | OpenAI')
    await openReasoningMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '低' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '思考强度' }).textContent).toBe('低'))
    const patch = requests.find((entry) => entry.method === 'PATCH')
    expect(patch?.url.pathname).toBe('/api/v1/sessions/s_1')
    expect(patch?.bodyText).toBe(JSON.stringify({ reasoningEffort: 'low' }))
  })

  it('PATCHes reasoningEffort null when 跟随提供商 is chosen back', async () => {
    const world = sessionWorld({ session: makeSession({ model: 'gpt-5', reasoningEffort: 'high' }) })
    const { requests } = renderControls(world)
    await screen.findByText('高')
    await openReasoningMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '跟随提供商' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '思考强度' }).textContent).toBe('跟随提供商'))
    const patch = requests.find((entry) => entry.method === 'PATCH')
    expect(patch?.bodyText).toBe(JSON.stringify({ reasoningEffort: null }))
  })

  it('disables the thinking pill when no model applies (no pinned model, no default)', async () => {
    const world = sessionWorld({ session: makeSession({ model: null }) })
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/settings') {
        return jsonResponse(200, {
          ...SETTINGS,
          chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
        })
      }
      return world(request)
    }
    renderControls(handler)
    await screen.findByText('跟随默认')
    const pill = screen.getByRole('button', { name: '思考强度' })
    expect(pill.getAttribute('disabled')).not.toBeNull()
  })

  // specs/web/SPEC.md R10 (S-04 R25, card W2): the 计划 toggle sits beside the
  // sandbox pill; on PATCHes {mode:"plan"}, off PATCHes {mode:"default"}.
  it('renders the plan toggle inactive by default and PATCHes {"mode":"plan"} on click (specs/web R10)', async () => {
    const world = sessionWorld({ session: makeSession() })
    const { requests } = renderControls(world)
    await screen.findByText('工作区可写')
    const toggle = screen.getByRole('button', { name: '计划模式' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('true'))
    const patch = requests.find((entry) => entry.method === 'PATCH')
    expect(patch?.url.pathname).toBe('/api/v1/sessions/s_1')
    expect(patch?.bodyText).toBe(JSON.stringify({ mode: 'plan' }))
  })

  it('shows the plan toggle active on a plan session and PATCHes {"mode":"default"} on click', async () => {
    const world = sessionWorld({ session: makeSession({ mode: 'plan' }) })
    const { requests } = renderControls(world)
    await screen.findByText('工作区可写')
    const toggle = screen.getByRole('button', { name: '计划模式' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('false'))
    const patch = requests.find((entry) => entry.method === 'PATCH')
    expect(patch?.bodyText).toBe(JSON.stringify({ mode: 'default' }))
  })

  it('rolls a failed mode switch back and toasts', async () => {
    const world = sessionWorld({ session: makeSession() })
    const handler: FetchHandler = (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1') {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      return world(request)
    }
    renderControls(handler)
    await screen.findByText('工作区可写')
    fireEvent.click(screen.getByRole('button', { name: '计划模式' }))
    await screen.findByText('计划模式切换失败，请重试。')
    expect(screen.getByRole('button', { name: '计划模式' }).getAttribute('aria-pressed')).toBe('false')
  })
})
