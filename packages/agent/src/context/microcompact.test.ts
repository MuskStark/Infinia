import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '@infinia/v2-protocol'

import { estimateContext } from './estimate.js'
import { microcompactToolResults } from './microcompact.js'
import { planContextCheckpoint } from './checkpoint.js'

/**
 * Tool-result microcompact (S-05 R23/R24, E21–E27, 〔2026-12-04 补〕; design
 * reference: ZCode compact/README.md §1.5 and compact/plan.md M4
 * `token_pressure`): old large tool results become placeholders before a
 * full summary compaction is paid for; the last two tool steps are never
 * touched and the pairing stays intact.
 */

const GIANT = 'a'.repeat(4_000) // ~1_000 tokens of ASCII by R1

function user(text: string): ChatMessage {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function assistantText(text: string): ChatMessage {
  return { role: 'assistant', content: [{ type: 'text', text }] }
}

function assistantCall(callId: string, name = 'run-command'): ChatMessage {
  return { role: 'assistant', content: [{ type: 'tool_call', callId, name, arguments: { command: 'ls' } }] }
}

function toolResult(callId: string, text: string, isError = false): ChatMessage {
  return { role: 'tool', content: [{ type: 'tool_result', callId, content: [{ type: 'text', text }], isError }] }
}

function clearedTextOf(messages: readonly ChatMessage[], index: number): string {
  const message = messages[index]
  if (message === undefined || message.role !== 'tool') throw new Error(`message ${index} is not a tool message`)
  const part = message.content[0]
  if (part === undefined || part.type !== 'tool_result') throw new Error(`message ${index} has no tool_result part`)
  if (part.content.length !== 1) throw new Error(`message ${index} was not replaced by a single text part`)
  const text = part.content[0]
  if (text === undefined || text.type !== 'text') throw new Error(`message ${index} replacement is not text`)
  return text.text
}

describe('microcompactToolResults (S-05 R23, E21–E25)', () => {
  it('E21: old large results are cleared; the last two steps are untouched; input stays intact', () => {
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('c1', GIANT),
      assistantCall('c2'),
      toolResult('c2', GIANT),
      assistantCall('c3'),
      toolResult('c3', GIANT), // recent step 2: large but protected
      assistantCall('c4'),
      toolResult('c4', 'ok'), // recent step 1: small
      user('q1'),
    ]
    const frozen = structuredClone(history)

    const result = microcompactToolResults(history)

    expect(result.kind).toBe('micro')
    expect(result.cleared).toBe(2)
    // Only the two oldest steps' results became placeholders.
    expect(clearedTextOf(result.messages, 2)).toContain('[tool result cleared: run-command ')
    expect(clearedTextOf(result.messages, 4)).toContain('[tool result cleared: run-command ')
    // The protected window (steps c3/c4) is byte-identical, giant included.
    expect(result.messages[6]).toEqual(history[6])
    expect(result.messages[8]).toEqual(history[8])
    // Everything else keeps its references/order; the input array is untouched.
    expect(result.messages[0]).toBe(history[0])
    expect(history).toEqual(frozen)
  })

  it('E21: the placeholder names the tool, previews 80 single-line chars and reports the byte count', () => {
    const original = `${'x'.repeat(90)}\nsecond line` // 102 bytes, newline folded before the 80-code-point cut
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1', 'read-file'),
      toolResult('c1', original),
      assistantCall('c2'),
      toolResult('c2', 'ok'),
      assistantCall('c3'),
      toolResult('c3', 'ok'),
      user('q1'),
    ]

    const result = microcompactToolResults(history, { minBytes: 50 })

    expect(result.cleared).toBe(1)
    expect(clearedTextOf(result.messages, 2)).toBe(
      `[tool result cleared: read-file ${'x'.repeat(80)}… (102 bytes); rerun the tool if you need it again]`,
    )
  })

  it('E22: results at or below minBytes are never candidates', () => {
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('c1', 'a'.repeat(2_000)), // exactly minBytes → not a candidate
      assistantCall('c2'),
      toolResult('c2', 'a'.repeat(2_001)), // one byte over → candidate
      assistantCall('c3'),
      toolResult('c3', 'ok'),
      assistantCall('c4'),
      toolResult('c4', 'ok'),
      user('q1'),
    ]

    const result = microcompactToolResults(history)

    expect(result.cleared).toBe(1)
    expect(result.messages[2]).toEqual(history[2])
    expect(clearedTextOf(result.messages, 4)).toContain('[tool result cleared:')
  })

  it('E23: cleared error results keep callId and isError; pairing is not broken', () => {
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('c1', GIANT, true),
      assistantCall('c2'),
      toolResult('c2', 'ok'),
      assistantCall('c3'),
      toolResult('c3', 'ok'),
      user('q1'),
    ]

    const result = microcompactToolResults(history)

    expect(result.cleared).toBe(1)
    const message = result.messages[2]
    if (message === undefined || message.role !== 'tool') throw new Error('expected a tool message')
    expect(message.content).toHaveLength(1)
    const part = message.content[0]
    if (part === undefined || part.type !== 'tool_result') throw new Error('expected a tool_result part')
    expect(part.callId).toBe('c1')
    expect(part.isError).toBe(true)
    expect(part.content).toEqual([
      { type: 'text', text: expect.stringContaining('[tool result cleared: run-command ') },
    ])
    // The corresponding tool_call in the assistant message is untouched.
    expect(result.messages[1]).toEqual(history[1])
  })

  it('E24: clears oldest-first and stops once the estimate reaches targetRatio of the pre-clear estimate', () => {
    const giant = 'a'.repeat(2_000) // ~500 tokens each
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('c1', giant),
      assistantCall('c2'),
      toolResult('c2', giant),
      assistantCall('c3'),
      toolResult('c3', giant),
      assistantCall('c4'),
      toolResult('c4', 'ok'),
      user('q1'),
    ]
    const pre = estimateContext({ messages: history })

    const result = microcompactToolResults(history, { minBytes: 1_000 })

    expect(result.cleared).toBe(2)
    // Oldest first: c1 and c2 cleared, c3 still original.
    expect(clearedTextOf(result.messages, 2)).toContain('[tool result cleared:')
    expect(clearedTextOf(result.messages, 4)).toContain('[tool result cleared:')
    expect(result.messages[6]).toEqual(history[6])
    const after = estimateContext({ messages: result.messages })
    expect(after).toBeLessThanOrEqual(pre * 0.5)
  })

  it('E25: no tool messages → unchanged, cleared 0', () => {
    const history: ChatMessage[] = [user('你好'), assistantText('世界'), user('q1')]

    const result = microcompactToolResults(history)

    expect(result.cleared).toBe(0)
    expect(result.messages).toEqual(history)
    expect(result.kind).toBe('micro')
  })

  it('E25: fewer tool steps than the protection window → nothing is a candidate', () => {
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('c1', GIANT),
      user('q1'),
    ]

    const result = microcompactToolResults(history)

    expect(result.cleared).toBe(0)
    expect(result.messages).toEqual(history)
  })

  it('E23: an unknown callId falls back to tool name "unknown"', () => {
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('orphan', GIANT),
      assistantCall('c2'),
      toolResult('c2', 'ok'),
      assistantCall('c3'),
      toolResult('c3', 'ok'),
      user('q1'),
    ]

    const result = microcompactToolResults(history)

    expect(result.cleared).toBe(1)
    expect(clearedTextOf(result.messages, 2)).toContain('[tool result cleared: unknown ')
  })
})

describe('checkpoint trigger (S-05 R24, E26/E27)', () => {
  const model = { contextWindow: 1_000, maxOutput: 500 } // budget 500, threshold 400

  it('E26: just over the threshold with a clearable result → microcompact only, no compaction plan', () => {
    const history: ChatMessage[] = [
      user('q0'),
      assistantCall('c1'),
      toolResult('c1', GIANT), // ~1_000 tokens old result
      assistantCall('c2'),
      toolResult('c2', 'ok'),
      assistantCall('c3'),
      toolResult('c3', 'ok'),
      user('q1'),
    ]
    const pre = estimateContext({ messages: history })
    expect(pre).toBeGreaterThanOrEqual(400) // construction guard: the checkpoint fires

    const plan = planContextCheckpoint({ history, tools: [], ...model })

    if (plan.action !== 'ok') throw new Error(`expected an ok plan, got ${plan.action}`)
    expect(plan.kind).toBe('micro')
    expect(plan.history).toBeDefined()
    const cleared = plan.history
    if (cleared === undefined) throw new Error('expected the cleared history')
    expect(cleared).toHaveLength(history.length)
    expect(clearedTextOf(cleared, 2)).toContain('[tool result cleared: run-command')
    // Below the threshold again, so no summary request and no full compaction.
    expect(estimateContext({ messages: cleared })).toBeLessThan(400)
  })

  it('E27: still over the threshold after microcompact → the compaction plan carries the cleared history', () => {
    const history: ChatMessage[] = [
      user('汉'.repeat(400)), // 800 tokens of CJK scaffolding that microcompact cannot touch
      assistantText('汉'.repeat(400)), // another 800 tokens
      user('q1'),
      assistantCall('c1'),
      toolResult('c1', GIANT), // ~1_000 tokens old result
      assistantCall('c2'),
      toolResult('c2', 'ok'),
      assistantCall('c3'),
      toolResult('c3', 'ok'),
      user('q2'),
    ]
    const model2 = { contextWindow: 2_000, maxOutput: 500 } // budget 1_500, threshold 1_200
    const pre = estimateContext({ messages: history })
    expect(pre).toBeGreaterThanOrEqual(1_200) // construction guard

    const plan = planContextCheckpoint({ history, tools: [], ...model2 })

    if (plan.action !== 'compact') throw new Error(`expected a compact plan, got ${plan.action}`)
    expect(plan.budget).toBe(1_500)
    expect(plan.history).toBeDefined()
    const cleared = plan.history
    if (cleared === undefined) throw new Error('expected the microcompacted history')
    // The full compaction input is the cleared history: the old giant is a placeholder now.
    expect(clearedTextOf(cleared, 4)).toContain('[tool result cleared: run-command')
    expect(estimateContext({ messages: cleared })).toBeGreaterThanOrEqual(1_200)
  })
})
