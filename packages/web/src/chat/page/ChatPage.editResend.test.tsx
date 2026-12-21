// F2.13 遗留, page wiring: the chat page turns the editor's confirm into
// POST /api/v1/sessions/:id/messages/:turnId/edit — through the client SDK
// wrapper (`api.sessions.editAndResend`, 收尾卡 item 4; the web layer only
// adds the empty-text guard) — and toasts on failure. The transport is the
// harness's fake Api fetch, so the assertions ride the recorded requests.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { resetSessionViews, sessionViewIsHydrated } from '../session/viewStore.js'
import type { EventStreamConnect } from '../session/stream.js'
import { createEventPump, jsonResponse, renderChatRoute, type ChatHarness, type FetchHandler } from '../../test/chatHarness.js'
import type { RecordedRequest } from '../../test/chatHarness.js'
import type { Event } from '@infinia/v2-client'
import { chatWorld, makeSession, turnCompletedEvent } from '../../test/chatWorld.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  resetSessionViews()
})

const SESSION = makeSession()

const startedEvent = (
  seq: number,
  turnId: string,
  text: string,
  attachments?: ReadonlyArray<{ id: string; name: string; mediaType: string }>,
): Event => ({
  seq,
  ts: '2026-12-01T08:00:00Z',
  sessionId: SESSION.id,
  turnId,
  type: 'turn.started',
  payload: { turnId, input: { text, ...(attachments !== undefined ? { attachments: [...attachments] } : {}) } },
})

/** The happy-path world: the session exists, unknown routes 404. */
function editWorld(): FetchHandler {
  const world = chatWorld({ sessions: [SESSION], detail: SESSION })
  return (request) => world.handler(request)
}

/** Mounts the session page with two finished user turns (t_1, t_2). */
async function renderSessionWithMessages(handler: FetchHandler = editWorld()): Promise<ChatHarness> {
  // The harness owns the event pump: its `emit` is the transport.
  const harness = renderChatRoute(`/sessions/${SESSION.id}`, { handler })
  // The page mounts first, then the session's events arrive (the ChatPage
  // harness convention: act-wrapped emits after the header title lands).
  await screen.findByRole('heading', { name: SESSION.title })
  act(() => {
    harness.emit(startedEvent(1, 't_1', '第一条'))
    harness.emit(turnCompletedEvent(SESSION.id, 2, 't_1'))
    harness.emit(startedEvent(3, 't_2', '第二条'))
    harness.emit(turnCompletedEvent(SESSION.id, 4, 't_2'))
  })
  await screen.findByText('第二条')
  return harness
}

describe('ChatPage edit-and-resend wiring', () => {
  it('POSTs the edited text to the edit route on confirm', async () => {
    const harness = await renderSessionWithMessages()

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '改好了' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))

    const editPath = `/api/v1/sessions/${SESSION.id}/messages/t_2/edit`
    await waitFor(() => {
      const editCalls = harness.requests.filter((request) => String(request.url).endsWith(editPath))
      expect(editCalls.length).toBe(1)
    })
    const editCalls = harness.requests.filter((request) => String(request.url).endsWith(editPath))
    const edit = editCalls[0]!
    expect(String(edit.url)).toBe(`http://127.0.0.1:8787${editPath}`)
    expect(edit.method).toBe('POST')
    expect(JSON.parse(edit.bodyText ?? '')).toEqual({ text: '改好了' })
  })

  it('drops the rewound question and answer and replays the truncated log', async () => {
    // The session is hydrated here (the replay reaches its boundary), so the
    // reset must clear both the fold and the hydrated mark — otherwise the
    // page would keep the pre-edit timeline and never replay.
    const pump = createEventPump()
    let log: readonly Event[] = [
      startedEvent(1, 't_1', '第一条'),
      turnCompletedEvent(SESSION.id, 2, 't_1'),
      startedEvent(3, 't_2', '第二条'),
      turnCompletedEvent(SESSION.id, 4, 't_2'),
    ]
    const connect: EventStreamConnect = (options) => {
      if (options.sessionId !== undefined) {
        return (async function* () {
          for (const event of log) yield event
          options.onReplayEnd?.()
        })()
      }
      return pump.connect(options)
    }
    const editPath = `/api/v1/sessions/${SESSION.id}/messages/t_2/edit`
    const answering: FetchHandler = (request: RecordedRequest) =>
      request.url.pathname === editPath && request.method === 'POST'
        ? jsonResponse(200, { id: 't_3', sessionId: SESSION.id, status: 'running' })
        : editWorld()(request)
    const harness = renderChatRoute(`/sessions/${SESSION.id}`, { handler: answering, connect })
    await screen.findByText('第二条')
    expect(sessionViewIsHydrated(SESSION.id)).toBe(true)

    // The edit succeeds: the server rewound t_2 and answered the edited text.
    log = [...log.slice(0, 2), startedEvent(5, 't_3', '改好了'), turnCompletedEvent(SESSION.id, 6, 't_3')]
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '改好了' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))

    await screen.findByText('改好了')
    expect(screen.queryByText('第二条')).toBeNull()
    expect(screen.queryByText('第一条')).toBeTruthy()
    expect(sessionViewIsHydrated(SESSION.id)).toBe(true)
    await harness.unmount()
  })

  it('toasts instead of throwing when the edit call fails', async () => {
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    const failing: FetchHandler = (request) => {
      if (
        request.url.pathname === `/api/v1/sessions/${SESSION.id}/messages/t_2/edit` &&
        request.method === 'POST'
      ) {
        return new Response(
          JSON.stringify({ error: { code: 'SESSION_BUSY', message: 'busy' } }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return world.handler(request)
    }
    await renderSessionWithMessages(failing)

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '改好了' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))

    expect(await screen.findByText('编辑重发失败。')).toBeTruthy()
  })

  // R166 (specs/web, card W-G): the editor's chip list rides the resend body.
  it('removing the prefilled chip and adding an upload posts exactly {text, attachments:["a_2"]} (E289 ②)', async () => {
    const editPath = `/api/v1/sessions/${SESSION.id}/messages/t_2/edit`
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    const uploadsAndEdits: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/uploads' && request.method === 'POST') {
        return jsonResponse(201, { id: 'a_2', name: '新文件.png', sizeBytes: 1, mediaType: 'image/png' })
      }
      if (request.url.pathname === editPath && request.method === 'POST') {
        return jsonResponse(201, { id: 't_3', sessionId: SESSION.id, status: 'running' })
      }
      return world.handler(request)
    }
    const harness = renderChatRoute(`/sessions/${SESSION.id}`, { handler: uploadsAndEdits })
    await screen.findByRole('heading', { name: SESSION.title })
    act(() => {
      harness.emit(startedEvent(1, 't_1', '第一条'))
      harness.emit(turnCompletedEvent(SESSION.id, 2, 't_1'))
      harness.emit(
        startedEvent(3, 't_2', '第二条', [{ id: 'a_1', name: '旧文件.png', mediaType: 'image/png' }]),
      )
      harness.emit(turnCompletedEvent(SESSION.id, 4, 't_2'))
    })
    await screen.findByText('第二条')

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    // E289 ①: the prefilled chip of the turn's current attachment.
    expect(document.querySelectorAll('[data-part="edit-attachment-chip"]')).toHaveLength(1)
    expect(document.querySelector('[data-part="edit-attachment-chip"]')?.textContent).toContain('旧文件.png')
    // Remove the prefilled a_1…
    fireEvent.click(document.querySelector('[data-part="edit-attachment-chip"] [data-part="chip-remove"]')!)
    // …then pick a file through the browser platform's file input. The
    // composer's paperclip shares the 添加附件 label — scope to the editor.
    fireEvent.click(document.querySelector('[data-part="user-message-edit"] [data-part="edit-add-attachment"]')!)
    await waitFor(() => {
      expect(document.body.querySelector('input[type="file"]')).not.toBeNull()
    })
    const picker = document.body.querySelector('input[type="file"]') as HTMLInputElement
    Object.defineProperty(picker, 'files', {
      value: [new File(['bytes'], '新文件.png', { type: 'image/png' })],
      configurable: true,
    })
    fireEvent(picker, new Event('change', { bubbles: true }))
    // The upload settles before the submit (the confirm is disabled while pending).
    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="edit-attachment-chip"]')).toHaveLength(1)
      expect(document.querySelector('[data-part="edit-attachment-chip"]')?.getAttribute('data-state')).toBe('done')
    })

    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '新文本' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))

    await waitFor(() => {
      const editCalls = harness.requests.filter((request) => String(request.url).endsWith(editPath))
      expect(editCalls.length).toBe(1)
    })
    const edit = harness.requests.filter((request) => String(request.url).endsWith(editPath))[0]!
    expect(JSON.parse(edit.bodyText ?? '')).toEqual({ text: '新文本', attachments: ['a_2'] })
    const upload = harness.requests.find(
      (request) => request.url.pathname === '/api/v1/uploads' && request.method === 'POST',
    )
    expect(upload?.url.searchParams.get('name')).toBe('新文件.png')
    await harness.unmount()
  })

  it('submitting with no chip touched posts a body of EXACTLY {text} — no attachments key (R166)', async () => {
    const harness = await renderSessionWithMessages()

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '改好了' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))

    const editPath = `/api/v1/sessions/${SESSION.id}/messages/t_2/edit`
    await waitFor(() => {
      const editCalls = harness.requests.filter((request) => String(request.url).endsWith(editPath))
      expect(editCalls.length).toBe(1)
    })
    const edit = harness.requests.filter((request) => String(request.url).endsWith(editPath))[0]!
    // Byte-identical to the pre-R166 wire body.
    expect(edit.bodyText).toBe(JSON.stringify({ text: '改好了' }))
    await harness.unmount()
  })
})
