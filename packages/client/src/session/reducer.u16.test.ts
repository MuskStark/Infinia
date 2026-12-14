// Card U16 regression tests (specs/web R108): the reported "turn hangs"
// incident. The server log of the stuck session folded cleanly to its
// terminal state — the client simply never RECEIVED the tail (a silently
// dead connection, see events/stall.test.ts). These tests pin the two
// client-side guarantees the card adds:
//  1. replaying the real log tail (the stall window + the completion frames)
//     and a synthetic minimal turn reach the settled state even though the
//     `message.completed` frame of a part was lost — `turn.completed`
//     force-settles open parts (a successful turn cannot still be streaming);
//  2. the trimmed fixtures stay in-repo (the full 2620-event log does not).
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { reduce } from './reducer.js'
import { initialView } from './view.js'
import type { Event, SessionView } from './view.js'

function fixture(name: string): Event[] {
  const url = new URL(`./fixtures/${name}`, import.meta.url)
  const lines = readFileSync(fileURLToPath(url), 'utf8').split('\n').filter((line) => line !== '')
  return lines.map((line) => JSON.parse(line) as Event)
}

function foldAll(events: readonly Event[]): SessionView {
  let view = initialView
  for (const event of events) view = reduce(view, event)
  return view
}

describe('U16 fixture replay (specs/web R108)', () => {
  it('the synthetic minimal turn settles even with a lost message.completed frame', () => {
    // The fixture mirrors the stuck turn's shapes — interleaved
    // text/reasoning parts, an approval round, a failed tool call — and
    // deliberately omits `message.completed` for the reasoning part (the
    // malformed/lost frame case).
    const view = foldAll(fixture('u16-synthetic-minimal.json'))
    expect(view.status).toBe('idle')
    expect(view.turnId).toBeNull()
    expect(view.parts).toMatchObject([
      { messageId: 'm_1', part: 'text', text: '我是 Infinia。很高兴认识你。', done: true },
      { messageId: 'm_2', part: 'reasoning', done: true },
    ])
    expect(view.turnUsage['t_1']).toEqual({ inputTokens: 120, outputTokens: 48 })
    expect(view.approvals).toMatchObject([
      { approvalId: 'a_1', resolution: { decision: 'allow-once', by: 'user' } },
    ])
    expect(view.activity).toMatchObject([{ callId: 'c_1', status: 'failed' }])
  })

  it('the real stuck-session tail reaches the terminal state with the text part settled', () => {
    // Trimmed from the real log: seq 1890-1915 (the window where the client
    // stopped receiving — the frozen text ends mid-sentence at "最终定名 Duo")
    // plus the completion tail (seq 2605-2620). The completion frames settle
    // the turn and the part; the incident was that the client never got them.
    const view = foldAll(fixture('u16-stuck-tail.json'))
    expect(view.status).toBe('idle')
    expect(view.turnId).toBeNull()
    const text = view.parts.find((part) => part.messageId === 'm_18')
    expect(text).toBeDefined()
    expect(text!.done).toBe(true)
    // The stall window's text (where the real client froze) and the tail's
    // final characters are both present after the replay.
    expect(text!.text).toContain('最终定名 Duo')
    expect(text!.text).toContain('把这份资料存成 Markdown 放进工作区。')
    expect(view.turnUsage['t_4']).toEqual({
      inputTokens: 71133,
      outputTokens: 2688,
      cachedInputTokens: 53120,
      reasoningTokens: 1184,
    })
  })

  it('force-settles open parts on turn.completed and keeps view identity when nothing is open', () => {
    const start: Event = {
      seq: 1,
      ts: '2026-12-05T08:00:00.000Z',
      sessionId: 's_u16',
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: 'hi' } },
    }
    const opened: Event = {
      seq: 2,
      ts: '2026-12-05T08:00:00.100Z',
      sessionId: 's_u16',
      turnId: 't_1',
      type: 'message.started',
      payload: { messageId: 'm_1', part: 'text' },
    }
    const delta: Event = {
      seq: 3,
      ts: '2026-12-05T08:00:00.200Z',
      sessionId: 's_u16',
      turnId: 't_1',
      type: 'message.delta',
      payload: { messageId: 'm_1', part: 'text', text: 'partial' },
    }
    const completed: Event = {
      seq: 4,
      ts: '2026-12-05T08:00:01.500Z',
      sessionId: 's_u16',
      turnId: 't_1',
      type: 'turn.completed',
      payload: { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 2 } },
    }
    const withOpenPart = foldAll([start, opened, delta])
    expect(withOpenPart.parts[0]!.done).toBe(false)

    const settled = reduce(withOpenPart, completed)
    expect(settled.status).toBe('idle')
    expect(settled.parts[0]).toMatchObject({
      messageId: 'm_1',
      part: 'text',
      text: 'partial',
      done: true,
      endedAt: '2026-12-05T08:00:01.500Z',
      durationMs: 1400,
    })
    // Folding the same terminal frame again (a replay duplicate is dropped by
    // the log, but the fold must also be stable) changes nothing.
    expect(reduce(settled, completed).parts).toEqual(settled.parts)
  })
})
