// Card V-G (specs/web R159, example E282): a `context.compacted` frame
// enters the timeline at its arrival position as the 清除上下文 boundary
// entry, while `lastCompaction` keeps feeding the composer-adjacent notice.
// The fold dedupes on the frame's envelope `ts` — a redelivered frame never
// appends twice and a second compaction gets its own boundary — so
// replaying the same log rebuilds the same positions (R24/R140 replay is
// unchanged: the fold stays a pure function of the event list).
import { describe, expect, it } from 'vitest'
import { reduce } from './reducer.js'
import { initialView, type Event, type SessionView } from './view.js'

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq
const T0 = Date.UTC(2026, 11, 1, 8, 0, 0)
const tsAt = (ms: number): string => new Date(T0 + ms).toISOString()

function turnStarted(turnId: string, text: string, ts: string): Event {
  return { seq: next(), ts, sessionId: SID, turnId, type: 'turn.started', payload: { turnId, input: { text } } }
}
function messageStarted(messageId: string, ts: string): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'message.started', payload: { messageId, part: 'text' } }
}
function messageDelta(messageId: string, text: string, ts: string): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'message.delta', payload: { messageId, part: 'text', text } }
}
function messageCompleted(messageId: string, ts: string): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'message.completed', payload: { messageId, part: 'text' } }
}
function turnCompleted(turnId: string, ts: string): Event {
  return { seq: next(), ts, sessionId: SID, turnId, type: 'turn.completed', payload: { turnId, usage: { inputTokens: 10, outputTokens: 20 } } }
}
function contextCompacted(ts: string, droppedMessages = 4): Event {
  return {
    seq: next(), ts, sessionId: SID, turnId: null, type: 'context.compacted',
    payload: { summary: 'earlier turns summarized', droppedMessages },
  }
}

/** E282's log shape: five frames of turn t_1, the compaction, then turn t_2. */
function compactedLog(): Event[] {
  return [
    turnStarted('t_1', '第一问', tsAt(0)),
    messageStarted('m_1', tsAt(10)),
    messageDelta('m_1', '第一答', tsAt(20)),
    messageCompleted('m_1', tsAt(30)),
    turnCompleted('t_1', tsAt(40)),
    contextCompacted(tsAt(50)),
    turnStarted('t_2', '第二问', tsAt(60)),
  ]
}

function fold(events: Event[]): SessionView {
  let view = initialView
  for (const event of events) view = reduce(view, event)
  return view
}

describe('context.compacted timeline fold (specs/web R159, card V-G)', () => {
  it('appends the boundary entry at its arrival position and keeps lastCompaction (E282)', () => {
    const view = fold(compactedLog())
    expect(view.timeline.map((entry) => entry.kind)).toEqual([
      'user-message',
      'message',
      'context-boundary',
      'user-message',
    ])
    // The boundary sits exactly where the frame arrived, carrying its ts.
    expect(view.timeline[2]).toEqual({ kind: 'context-boundary', at: tsAt(50) })
    // The notice above the composer still reads the compaction record.
    expect(view.lastCompaction).toEqual({ summary: 'earlier turns summarized', droppedMessages: 4 })
  })

  it('refolds the same log into the identical timeline — no duplicate boundaries', () => {
    const events = compactedLog()
    expect(fold(events).timeline).toEqual(fold(events).timeline)
    expect(fold(events).timeline.filter((entry) => entry.kind === 'context-boundary')).toHaveLength(1)
  })

  it('a redelivered context.compacted frame does not append a second boundary', () => {
    const once = fold(compactedLog())
    // The same frame delivered again (fresh envelope seq, same ts): the
    // entryKey dedupe keeps one boundary, like every other timeline entry.
    const twice = fold([...compactedLog(), contextCompacted(tsAt(50))])
    expect(twice.timeline).toEqual(once.timeline)
  })

  it('a second compaction gets its own boundary at its own position', () => {
    const events = compactedLog()
    const view = fold([
      ...events,
      contextCompacted(tsAt(70), 6),
      turnStarted('t_3', '第三问', tsAt(80)),
    ])
    expect(view.timeline.map((entry) => entry.kind)).toEqual([
      'user-message',
      'message',
      'context-boundary',
      'user-message',
      'context-boundary',
      'user-message',
    ])
    expect(view.timeline[4]).toEqual({ kind: 'context-boundary', at: tsAt(70) })
    // The notice reflects the latest compaction only.
    expect(view.lastCompaction).toEqual({ summary: 'earlier turns summarized', droppedMessages: 6 })
  })
})
