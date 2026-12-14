// Turn-cancel wiring acceptance: while a turn is running, the stop button
// and Esc both post POST /sessions/:id/cancel; a failing cancel request
// only toasts (the event stream stays the truth about the turn). Fixtures
// and the harness live in src/test/composerWorld.tsx.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import { composerWorld, renderComposer, type RenderedComposer } from '../../test/composerWorld.js'
import { jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

/** Mounts the composer and flips the view to a running turn. */
async function runningComposer(
  handler: (request: RecordedRequest) => Response,
): Promise<RenderedComposer> {
  const harness = renderComposer({ sessionId: 's_01', handler })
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
  return harness
}

const cancelPosts = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/sessions/s_01/cancel')

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

describe('ChatComposer turn cancel', () => {
  it('the stop button posts the cancel route while a turn runs', async () => {
    const harness = await runningComposer(composerWorld())

    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    await waitFor(() => {
      expect(cancelPosts(harness.requests)).toHaveLength(1)
    })
    harness.unmount()
  })

  it('Esc posts the cancel route while a turn runs', async () => {
    const harness = await runningComposer(composerWorld())

    fireEvent.keyDown(textarea(), { key: 'Escape' })
    await waitFor(() => {
      expect(cancelPosts(harness.requests)).toHaveLength(1)
    })
    harness.unmount()
  })

  it('a failing cancel request only toasts', async () => {
    const failing: (request: RecordedRequest) => Response = (request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/sessions/s_01/cancel') {
        return jsonResponse(500, { error: { code: 'CANCEL_FAILED', message: 'no' } })
      }
      return composerWorld()(request)
    }
    const harness = await runningComposer(failing)

    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    expect(await screen.findByText('取消失败，请重试。')).toBeTruthy()
    harness.unmount()
  })
})
