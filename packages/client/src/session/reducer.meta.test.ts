// 〔2026-12-10 · S-07 R23〕the MCP answer's `_meta` rides `tool.call.completed`
// verbatim and lands on the activity step as `meta` (card R6.7 §1): the web
// host hands it to the App after the handshake (R27). Everything else about
// the step is untouched; frames without `meta` leave the field absent.
import { describe, expect, it } from 'vitest'

import { initialView, type Event } from './view.js'
import { reduce } from './reducer.js'

const TS = '2026-12-10T08:00:00.000Z'
const SID = 's_meta'
const TURN = 't_1'
let seq = 0
const next = (): number => ++seq

function toolCompleted(meta: Record<string, unknown> | undefined): Event {
  return {
    seq: next(),
    ts: TS,
    sessionId: SID,
    turnId: TURN,
    type: 'tool.call.completed',
    payload: {
      callId: 'c_1',
      tool: 'mcp__m1__analyze',
      effect: 'read',
      target: 'workbook',
      durationMs: 120,
      summary: 'analyzed',
      output: { sheets: [] },
      ...(meta !== undefined ? { meta } : {}),
    },
  }
}

function toolCreated(): Event {
  return {
    seq: next(),
    ts: TS,
    sessionId: SID,
    turnId: TURN,
    type: 'tool.call.created',
    payload: { callId: 'c_1', tool: 'mcp__m1__analyze', effect: 'read', target: 'workbook' },
  }
}

describe('reduce · tool.call.completed meta (S-07 R23, card R6.7 §1)', () => {
  it('a completed frame with meta stores it verbatim on the step', () => {
    const meta = { ui: { resourceUri: 'ui://x/wizard' } }
    let view = reduce(initialView, toolCreated())
    view = reduce(view, toolCompleted(meta))
    const step = view.activity.find((candidate) => candidate.callId === 'c_1')
    expect(step?.meta).toBe(meta)
    expect(step?.status).toBe('completed')
  })

  it('a completed frame without meta leaves the field absent', () => {
    let view = reduce(initialView, toolCreated())
    view = reduce(view, toolCompleted(undefined))
    const step = view.activity.find((candidate) => candidate.callId === 'c_1')
    expect(step).toBeDefined()
    expect('meta' in (step as object)).toBe(false)
  })
})
