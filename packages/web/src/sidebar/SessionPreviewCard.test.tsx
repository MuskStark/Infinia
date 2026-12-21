// Card W-E acceptance, card half (specs/web R162; Cherry `SessionHoverPreview`
// content + `TopicListBody.tsx:280-286` — measurements only): the card renders
// EXACTLY the rows the data really carries — title (font-medium, truncate),
// project name (omitted for the unassigned group), model (override id, or the
// picker's followDefaultWith copy when following, or nothing), the local
// `YYYY-MM-DD HH:mm` updated stamp, and the two single-line truncated snippets
// (first user text, last assistant text) from the hydrated view, or — for a
// never-opened session — one lazy `GET …/preview` per page life (failure =
// no snippets, no toast, no retry).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Event, Session } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { ApiProvider } from '../chat/session/api.js'
import {
  ingestEvent,
  markSessionViewHydrated,
  resetSessionViews,
} from '../chat/session/viewStore.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { makeSession } from '../test/chatWorld.js'
import { SessionPreviewCard } from './SessionPreviewCard.js'
import { resetSessionPreviewCacheForTests } from './sessionPreview.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  resetSessionPreviewCacheForTests()
  resetSessionViews()
})

const SESSION: Session = makeSession({
  id: 's_card',
  title: '部署脚本排查',
  model: 'deepseek-v4-flash',
  updatedAt: '2026-12-16T01:05:00Z',
})

/** The settings answer the card's default-model lookup reads. The defaulted
 *  groups (memory/projects/budget/context) are omitted — their schema defaults
 *  fill them in (strictObject would reject the bare `{}`es). */
function settingsAnswer(defaultModelId: string | null, request: { url: URL }): Response {
  if (request.url.pathname === '/api/v1/settings') {
    return jsonResponse(200, {
      appearance: { theme: 'light', language: 'zh', fontSize: 14 },
      chat: { defaultModelId, defaultSandbox: 'workspace-write' },
      client: {},
      system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
    })
  }
  return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
}

function settingsHandler(defaultModelId: string | null): FetchHandler {
  return (request) => settingsAnswer(defaultModelId, request)
}

interface CardHarness {
  requests: { url: URL }[]
  unmount: () => void
}

function renderCard(options: {
  session?: Session
  projectName?: string | null
  handler?: FetchHandler
}): CardHarness {
  const session = options.session ?? SESSION
  // The row already resolved the 新会话 fallback for empty titles (R41) — the
  // card receives the SAME resolved title.
  const title = session.title === '' ? '新会话' : session.title
  const fake = createFakeApi(options.handler ?? settingsHandler(null))
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiProvider api={fake.api}>
        <SessionPreviewCard session={session} title={title} projectName={options.projectName ?? null} />
      </ApiProvider>
    </QueryClientProvider>,
  )
  return { requests: fake.requests, unmount: view.unmount }
}

/** Primes the view store with one user turn and one assistant text part. */
function hydrateWithTexts(sessionId: string): void {
  const events: Event[] = [
    {
      seq: 1,
      ts: '2026-12-16T08:00:00Z',
      sessionId,
      turnId: 't1',
      type: 'turn.started',
      payload: { turnId: 't1', input: { text: '帮我写一个脚本\n注意换行' } },
    },
    {
      seq: 2,
      ts: '2026-12-16T08:00:05Z',
      sessionId,
      turnId: 't1',
      type: 'message.delta',
      payload: { messageId: 'm1', part: 'text', text: '第一段回复\n最后一段' },
    },
    {
      seq: 3,
      ts: '2026-12-16T08:00:06Z',
      sessionId,
      turnId: 't1',
      type: 'message.completed',
      payload: { messageId: 'm1', part: 'text' },
    },
  ]
  act(() => {
    for (const event of events) ingestEvent(event)
    markSessionViewHydrated(sessionId)
  })
}

describe('SessionPreviewCard rows (R162 / E285)', () => {
  it('renders the medium-weight truncated title and the local updated stamp', () => {
    renderCard({ projectName: null })
    const title = document.querySelector('[data-part="session-preview-title"]')
    expect(title?.textContent).toBe('部署脚本排查')
    expect(title?.className).toContain('font-medium')
    expect(title?.className).toContain('truncate')
    const updated = document.querySelector('[data-part="session-preview-updated"]')
    expect(updated?.textContent).toMatch(/^更新时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  })

  it('renders the project name when the group has one, and omits the line for the unassigned group', () => {
    const { unmount } = renderCard({ projectName: '项目 A' })
    expect(document.querySelector('[data-part="session-preview-project"]')?.textContent).toBe('项目 A')
    unmount()
    renderCard({ projectName: null })
    expect(document.querySelector('[data-part="session-preview-project"]')).toBeNull()
  })

  it('a model override renders the id; model null + a configured default renders followDefaultWith', async () => {
    renderCard({ projectName: null })
    expect(document.querySelector('[data-part="session-preview-model"]')?.textContent).toBe('deepseek-v4-flash')
    // Now a following session against a configured default (m-a): the SAME
    // i18n key the picker uses (app.chat.picker.model.followDefaultWith).
    renderCard({
      session: makeSession({ id: 's_follow', title: '跟随会话', model: null }),
      handler: settingsHandler('m-a'),
    })
    expect(await screen.findByText('跟随默认（m-a）')).not.toBeNull()
  })

  it('model null + no configured default omits the model line entirely', async () => {
    renderCard({ session: makeSession({ id: 's_follow2', title: '跟随会话', model: null }) })
    await waitFor(() => {
      expect(screen.getByText('跟随会话')).not.toBeNull()
    })
    expect(document.querySelector('[data-part="session-preview-model"]')).toBeNull()
  })
})

describe('SessionPreviewCard snippets — hydrated view path (R162)', () => {
  it('renders the first user text and the last assistant text, single-line truncated in --text-3', () => {
    hydrateWithTexts(SESSION.id)
    renderCard({ projectName: null })
    const first = document.querySelector('[data-part="session-preview-first-user"]')
    const last = document.querySelector('[data-part="session-preview-last-assistant"]')
    expect(first?.textContent).toBe('帮我写一个脚本 注意换行')
    expect(last?.textContent).toBe('第一段回复 最后一段')
    for (const line of [first, last]) {
      expect(line?.className).toContain('truncate')
      expect(line?.className).toContain('text-[color:var(--text-3)]')
    }
  })

  it('a hydrated view without user or assistant text omits both lines (no placeholders)', () => {
    hydrateWithTexts('s_empty_other')
    renderCard({ session: makeSession({ id: 's_empty', title: '空会话' }) })
    expect(document.querySelector('[data-part="session-preview-first-user"]')).toBeNull()
    expect(document.querySelector('[data-part="session-preview-last-assistant"]')).toBeNull()
  })
})

describe('SessionPreviewCard snippets — lazy fetch path (R48, one fetch per page life)', () => {
  it('a non-hydrated session fetches the preview once and renders the arriving snippets', async () => {
    const handler: FetchHandler = (request) => {
      const settings = settingsAnswer(null, request)
      if (settings.status === 200) return settings
      if (request.url.pathname === '/api/v1/sessions/s_card/preview') {
        return jsonResponse(200, { firstUserText: '懒加载的提问', lastAssistantText: '懒加载的回答' })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const { requests } = renderCard({ handler })
    // Before the fetch lands the card shows only its known rows.
    expect(document.querySelector('[data-part="session-preview-first-user"]')).toBeNull()
    expect(await screen.findByText('懒加载的提问')).not.toBeNull()
    expect(await screen.findByText('懒加载的回答')).not.toBeNull()
    // Exactly ONE preview request (the settings GET is the only other call).
    const previewRequests = requests.filter((request) => request.url.pathname.endsWith('/preview'))
    expect(previewRequests).toHaveLength(1)
  })

  it('a fetch failure omits the snippets without a retry, a toast or an error', async () => {
    let previewCalls = 0
    const handler: FetchHandler = (request) => {
      const settings = settingsAnswer(null, request)
      if (settings.status === 200) return settings
      if (request.url.pathname === '/api/v1/sessions/s_card/preview') {
        previewCalls += 1
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    renderCard({ handler })
    await waitFor(
      () => {
        expect(previewCalls).toBe(1)
      },
      { timeout: 2000 },
    )
    // Let any (forbidden) retry settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(previewCalls).toBe(1)
    expect(document.querySelector('[data-part="session-preview-first-user"]')).toBeNull()
    expect(document.querySelector('[data-part="session-preview-last-assistant"]')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
