import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@infinia/v2-protocol'

import { planContextCheckpoint } from './checkpoint.js'
import { DEFAULT_CONTEXT_POLICY } from './policy.js'

/**
 * The policy-gated checkpoint (specs/context R5b/R6b/R25, E28/E30/E31): the
 * two switches and the message window decide before the threshold does. An
 * absent policy behaves exactly like the default one (R25 parity).
 */

const SMALL_MODEL = { contextWindow: 1000, maxOutput: 500 }

function cjkMessages(count: number, codePoints: number): ChatMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: [{ type: 'text' as const, text: `消息${i}${'汉'.repeat(codePoints)}` }],
  }))
}

describe('planContextCheckpoint policy gating (R5b/R6b, E28/E30/E31)', () => {
  it('E28: enabled=false short-circuits to ok regardless of the estimate', () => {
    const history = cjkMessages(7, 30) // well above the threshold of E15's rig
    const plan = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL, policy: { ...DEFAULT_CONTEXT_POLICY, enabled: false } })
    expect(plan).toEqual({ action: 'ok' })
  })

  it('parity: an absent policy behaves like the default one (R25)', () => {
    const history = cjkMessages(7, 30)
    const withPolicy = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL, policy: DEFAULT_CONTEXT_POLICY })
    const withoutPolicy = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL })
    expect(withPolicy).toEqual(withoutPolicy)
    expect(withPolicy.action).toBe('compact')
  })

  it('E30: a maxMessages window forces compaction even below the token threshold', () => {
    // Small ASCII messages: the estimate stays far below the threshold.
    const history: ChatMessage[] = Array.from({ length: 11 }, (_, i) => ({
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: [{ type: 'text' as const, text: `m${i}` }],
    }))
    const belowThreshold = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL })
    expect(belowThreshold.action).toBe('ok')
    const plan = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL, policy: { ...DEFAULT_CONTEXT_POLICY, maxMessages: 10 } })
    expect(plan).toEqual({ action: 'compact', budget: 500 })
  })

  it('E30: within the window the threshold alone decides (null = no window)', () => {
    const history = cjkMessages(5, 30) // 5 ≤ 10, estimate below threshold
    const plan = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL, policy: { ...DEFAULT_CONTEXT_POLICY, maxMessages: 10 } })
    expect(plan).toEqual({ action: 'ok' })
  })

  it('E31: compressEnabled=false micro-compacts but never compacts or fails', () => {
    // A large old tool result outside the two-step protection window: the
    // newest two steps (c2, c3) are protected, the older c1 result is a
    // candidate.
    const history: ChatMessage[] = [
      { role: 'assistant', content: [{ type: 'tool_call', callId: 'c1', name: 'read', arguments: { path: 'a' } }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'c1', isError: false, content: [{ type: 'text', text: 'x'.repeat(8000) }] }] },
      { role: 'assistant', content: [{ type: 'tool_call', callId: 'c2', name: 'read', arguments: { path: 'b' } }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'c2', isError: false, content: [{ type: 'text', text: 'tiny' }] }] },
      { role: 'assistant', content: [{ type: 'tool_call', callId: 'c3', name: 'read', arguments: { path: 'c' } }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'c3', isError: false, content: [{ type: 'text', text: 'small' }] }] },
      ...cjkMessages(6, 30),
    ]
    const policy = { ...DEFAULT_CONTEXT_POLICY, compressEnabled: false }
    const plan = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL, policy })
    expect(plan.action).toBe('ok')
    if (plan.action !== 'ok') throw new Error('expected ok')
    expect(plan.kind).toBe('micro')
    expect(plan.history?.[1]?.content[0]).toMatchObject({ type: 'tool_result', callId: 'c1' })
    if (plan.history?.[1]?.content[0]?.type !== 'tool_result') throw new Error('expected a tool_result')
    expect(plan.history[1].content[0].content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('tool result cleared') })
    // The protected newest steps' results are untouched.
    expect(plan.history?.[3]?.content[0]).toMatchObject({ type: 'tool_result', callId: 'c2', content: [{ type: 'text', text: 'tiny' }] })
    expect(plan.history?.[5]?.content[0]).toMatchObject({ type: 'tool_result', callId: 'c3', content: [{ type: 'text', text: 'small' }] })
  })

  it('E31: compressEnabled=false with nothing to clear stays ok (no overflow failure)', () => {
    // Four messages only: nothing foldable, estimate above the threshold —
    // with compression off this must NOT be an overflow.
    const history = cjkMessages(4, 200)
    const plan = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL, policy: { ...DEFAULT_CONTEXT_POLICY, compressEnabled: false } })
    expect(plan).toEqual({ action: 'ok' })
    // With compression on the same shape is the R11 overflow.
    const on = planContextCheckpoint({ history, tools: [], ...SMALL_MODEL })
    expect(on.action).toBe('overflow')
  })
})
