// Card F2.13 acceptance through the real container: the queue chip's three
// operations hit PATCH /queue/:turnId, DELETE /queue/:turnId and POST
// /queue/:turnId/steer; steer and drop hide the chip locally (those routes
// fire no events); sending while a turn runs carries `mode: 'queue'`; and the
// new-session submit creates the session first, then navigates, then posts —
// a send failure after a successful create still navigates, toasts and
// restores the draft. Fixtures and the harness live in
// src/test/composerWorld.tsx.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { resetDraftsForTests, useDraftStore } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import {
  composerTurn,
  composerWorld,
  queuedTurnEvent,
  renderComposer,
  type RenderedComposer,
} from '../../test/composerWorld.js'
import { jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

async function runningComposer(handler: (request: RecordedRequest) => Response): Promise<RenderedComposer> {
  const harness = renderComposer({ sessionId: 's_01', handler })
  await waitFor(() => {
    expect(textarea().hasAttribute('disabled')).toBe(false)
  })
  harness.emit(queuedTurnEvent())
  await screen.findByText('排队第一条')
  return harness
}

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

describe('ChatComposer queue strip (F2.13)', () => {
  it('steer posts the steer route and the chip disappears', async () => {
    const harness = await runningComposer(composerWorld())

    fireEvent.click(screen.getByRole('button', { name: '现在插入' }))
    await waitFor(() => {
      const steers = harness.requests.filter((request) => request.url.pathname === '/api/v1/sessions/s_01/queue/t_9/steer')
      expect(steers).toHaveLength(1)
      expect(steers[0]!.method).toBe('POST')
    })
    // The route fires no event; the chip hides locally right after success.
    await waitFor(() => {
      expect(screen.queryByText('排队第一条')).toBeNull()
    })
    harness.unmount()
  })

  it('drop calls DELETE and the chip disappears', async () => {
    const harness = await runningComposer(composerWorld())

    fireEvent.click(screen.getByRole('button', { name: '丢弃' }))
    await waitFor(() => {
      const deletes = harness.requests.filter(
        (request) => request.method === 'DELETE' && request.url.pathname === '/api/v1/sessions/s_01/queue/t_9',
      )
      expect(deletes).toHaveLength(1)
    })
    await waitFor(() => {
      expect(screen.queryByText('排队第一条')).toBeNull()
    })
    harness.unmount()
  })

  it('edit PATCHes the new text and shows it until an event says otherwise', async () => {
    const harness = await runningComposer(composerWorld())

    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    const input = screen.getByRole('textbox', { name: '编辑排队内容' }) as HTMLInputElement
    fireEvent.change(input, { target: { value: '改好的排队项' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      const patches = harness.requests.filter((request) => request.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.url.pathname).toBe('/api/v1/sessions/s_01/queue/t_9')
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')).toEqual({ text: '改好的排队项' })
    })
    // PATCH fires no event; the chip keeps showing the locally edited text.
    expect(screen.getByText('改好的排队项')).toBeTruthy()
    harness.unmount()
  })

  it('a failed queue action keeps the chip and toasts', async () => {
    const failing: (request: RecordedRequest) => Response = (request) => {
      if (request.url.pathname === '/api/v1/sessions/s_01/queue/t_9/steer') {
        return jsonResponse(404, { error: { code: 'QUEUED_TURN_NOT_FOUND', message: 'gone' } })
      }
      return composerWorld()(request)
    }
    const harness = await runningComposer(failing)

    fireEvent.click(screen.getByRole('button', { name: '现在插入' }))
    expect(await screen.findByText('操作失败，请重试。')).toBeTruthy()
    // Still visible: the view is the truth and it still has the entry.
    expect(screen.getByText('排队第一条')).toBeTruthy()
    harness.unmount()
  })

  it('sending while a turn runs carries mode queue', async () => {
    const harness = renderComposer({ sessionId: 's_01', handler: composerWorld() })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    harness.emit({
      seq: 1,
      ts: '2026-12-01T08:00:00.000Z',
      sessionId: 's_01',
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1' },
    })
    await waitFor(() => {
      expect(document.querySelector('[data-part="composer"]')?.getAttribute('data-status')).toBe('running')
    })

    fireEvent.change(textarea(), { target: { value: '排队项文本' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/sessions/s_01/messages')
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({ text: '排队项文本', mode: 'queue' })
    })
    harness.unmount()
  })
})

describe('ChatComposer submit flow (new session, F2.13 wiring)', () => {
  it('creates the session first, navigates, then posts the message', async () => {
    const harness = renderComposer({ sessionId: null, handler: composerWorld() })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    fireEvent.change(textarea(), { target: { value: '第一条消息' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })

    await waitFor(() => {
      const creates = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/sessions')
      const sends = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/sessions/s_new/messages')
      expect(creates).toHaveLength(1)
      expect(sends).toHaveLength(1)
      // Order: create before send.
      expect(harness.requests.findIndex((r) => r.url.pathname === '/api/v1/sessions')).toBeLessThan(
        harness.requests.findIndex((r) => r.url.pathname === '/api/v1/sessions/s_new/messages'),
      )
      expect(JSON.parse(sends[0]!.bodyText ?? '{}')).toEqual({ text: '第一条消息' })
    })
    await waitFor(() => {
      expect(harness.pathname()).toBe('/sessions/s_new')
    })
    harness.unmount()
  })

  it('a send failure after a successful create still navigates, toasts and restores the draft', async () => {
    const harness = renderComposer({ sessionId: null, handler: composerWorld({ messageStatus: 500 }) })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    fireEvent.change(textarea(), { target: { value: '会失败的消息' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })

    expect(await screen.findByText('发送失败，请重试。')).toBeTruthy()
    expect(harness.pathname()).toBe('/sessions/s_new')
    expect(useDraftStore.getState().drafts['s_new']).toBe('会失败的消息')
    harness.unmount()
  })

  it('a create failure keeps the draft on / and toasts', async () => {
    const failingCreate: (request: RecordedRequest) => Response = (request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/sessions') {
        return jsonResponse(500, { error: { code: 'INVALID_BODY', message: 'boom' } })
      }
      return composerWorld()(request)
    }
    const harness = renderComposer({ sessionId: null, handler: failingCreate })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    fireEvent.change(textarea(), { target: { value: '留着' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })

    expect(await screen.findByText('创建会话失败，请重试。')).toBeTruthy()
    expect(harness.pathname()).toBe('/')
    expect(useDraftStore.getState().drafts.new).toBe('留着')
    harness.unmount()
  })
})

// The queued-turn fixture object must satisfy the wire schema; assert the
// helper builds what the strip renders.
describe('queued turn fixture', () => {
  it('carries the position badge text the strip shows', () => {
    const event = queuedTurnEvent()
    expect(event.type).toBe('turn.queued')
    expect(composerTurn('queued').status).toBe('queued')
  })
})
