// Card U16 (specs/web/SPEC.md R108): one event whose fold throws must never
// stop the pump. The view store keeps the previous view for the bad frame
// (ingestEvent cannot throw), and the stream provider isolates the ingest
// call — a consumer throw closes the pump generator through the
// iterator-return protocol (the retry layer's catch never sees it), so ONE
// bad frame would silently kill the app-wide SSE for good: the reported
// "turn hangs" incident. The malformed frame here (a `turn.completed` whose
// payload lacks usage) is exactly the class the reducer cannot fold; it is
// built with a documented cast because malformed wire input is the point.
import { act, render, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { SessionStreamProvider } from './stream.js'
import { ingestEvent, resetSessionViews, useSessionView } from './viewStore.js'

beforeEach(() => {
  resetSessionViews()
})

const TS = '2026-12-01T08:00:00.000Z'

function turnStarted(sessionId: string, seq: number, turnId: string): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type: 'turn.started',
    payload: { turnId, input: { text: '你好' } },
  }
}

function messageDelta(sessionId: string, seq: number, turnId: string, text: string): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type: 'message.delta',
    payload: { messageId: `m_${seq}`, part: 'text', text },
  }
}

/** A `turn.completed` whose payload lacks `usage` — unfoldable (bad wire frame). */
function malformedTurnCompleted(sessionId: string, seq: number, turnId: string): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type: 'turn.completed',
    payload: { turnId },
  } as unknown as Event
}

function validTurnCompleted(sessionId: string, seq: number, turnId: string): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 1, outputTokens: 2 } },
  }
}

const SESSION = 's_u16'

describe('ingestEvent survives an unfoldable frame (specs/web R108)', () => {
  it('keeps the previous view for the bad frame and folds the following events', () => {
    const { result } = renderHook(() => useSessionView(SESSION))
    act(() => {
      ingestEvent(turnStarted(SESSION, 1, 't_1'))
      ingestEvent(messageDelta(SESSION, 2, 't_1', '部分'))
    })
    expect(result.current.status).toBe('running')

    act(() => {
      expect(() => ingestEvent(malformedTurnCompleted(SESSION, 3, 't_1'))).not.toThrow()
    })
    // The bad frame changed nothing — the previous view is kept.
    expect(result.current.status).toBe('running')
    expect(result.current.turnId).toBe('t_1')

    act(() => {
      ingestEvent(validTurnCompleted(SESSION, 4, 't_1'))
    })
    // And the pump keeps folding: the terminal frame settles the session.
    expect(result.current.status).toBe('idle')
    expect(result.current.turnId).toBeNull()
    expect(result.current.parts).toMatchObject([{ text: '部分', done: true }])
  })
})

describe('SessionStreamProvider keeps pumping past a bad frame (specs/web R108)', () => {
  it('ingests events after the one whose fold throws, with the error reported', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const delivered: Event[] = [
        turnStarted(SESSION, 1, 't_1'),
        messageDelta(SESSION, 2, 't_1', '部分'),
        malformedTurnCompleted(SESSION, 3, 't_1'),
        validTurnCompleted(SESSION, 4, 't_1'),
      ]
      async function* fakePump(): AsyncGenerator<Event> {
        for (const event of delivered) yield event
      }
      const connect = (): AsyncGenerator<Event> => fakePump()

      function Probe(): React.ReactNode {
        const view = useSessionView(SESSION)
        return (
          <span data-testid="probe">
            {view.status}:{view.turnId ?? 'none'}
          </span>
        )
      }

      render(
        <SessionStreamProvider
          seam={{ baseUrl: 'http://test.local', token: 't', fetch: window.fetch }}
          connect={connect}
        >
          <Probe />
        </SessionStreamProvider>,
      )

      // Old code: the throw at seq 3 exits the pump loop, seq 4 is never
      // ingested and the probe stays "running". New code: settled idle.
      await waitFor(() => {
        expect(document.querySelector('[data-testid="probe"]')?.textContent).toBe('idle:none')
      })
      // The bad frame was reported, not swallowed silently.
      expect(errorSpy).toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })
})
