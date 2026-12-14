import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '@infinia/v2-protocol'

import { createTestMachine } from './testing.js'

/**
 * R37 (S-05 R24 machine half): when the proactive checkpoint plan carries a
 * microcompacted working set (`kind:'micro'` ok decision, or a compact
 * decision over the cleared set), the machine adopts it before assembling the
 * request — no summary request, no `context.compacted`, and the next model
 * request contains the cleared placeholders.
 */

/** The 2400-byte old tool result the microcompact clears. */
const BIG_TEXT = 'a'.repeat(2400)

function seededHistory(): ChatMessage[] {
  return [
    { role: 'user', content: [{ type: 'text', text: '第一问' }] },
    {
      role: 'assistant',
      content: [{ type: 'tool_call', callId: 'c_old', name: 'read-file', arguments: { path: 'big.txt' } }],
    },
    {
      role: 'tool',
      content: [{ type: 'tool_result', callId: 'c_old', content: [{ type: 'text', text: BIG_TEXT }], isError: false }],
    },
    {
      role: 'assistant',
      content: [{ type: 'tool_call', callId: 'c_2', name: 'read-file', arguments: { path: 'b.txt' } }],
    },
    { role: 'tool', content: [{ type: 'tool_result', callId: 'c_2', content: [{ type: 'text', text: 'done' }], isError: false }] },
    {
      role: 'assistant',
      content: [{ type: 'tool_call', callId: 'c_3', name: 'read-file', arguments: { path: 'c.txt' } }],
    },
    { role: 'tool', content: [{ type: 'tool_result', callId: 'c_3', content: [{ type: 'text', text: 'done' }], isError: false }] },
  ]
}

describe('TurnMachine adopts the microcompacted checkpoint history (S-01 R37 / S-05 R24)', () => {
  it('E46: the request carries the cleared placeholder with no summary request and no compaction frame', async () => {
    // Budget 500, threshold 400: the seed estimates ~660 tokens (the 2400-byte
    // result alone ~600); clearing it drops the estimate well below 400, so
    // the checkpoint decides `ok` with `kind:'micro'` and a cleared history.
    const rig = createTestMachine({
      scripts: [{ steps: [{ event: { type: 'text.delta', delta: '好的' } }, { event: { type: 'finish', reason: 'stop' } }] }],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seededHistory(),
    })
    const outcome = await rig.machine.start({ text: '检查微压缩' })
    expect(outcome.status).toBe('completed')

    // Exactly ONE model request — no summary request was paid for.
    expect(rig.chat.requests).toHaveLength(1)
    const request = rig.chat.requests[0]
    expect(request).toBeDefined()
    // The request's working set is the CLEARED one: the placeholder text.
    expect(JSON.stringify(request)).toContain('tool result cleared: read-file')
    // The raw big text is gone (the placeholder preview keeps only 80 code points).
    expect(JSON.stringify(request)).not.toContain(BIG_TEXT)
    // The cleared placeholder rides the paired tool_result of `c_old`.
    const toolMessage = request?.messages.find(
      (message) => message.role === 'tool' && message.content.some((part) => part.type === 'tool_result' && part.callId === 'c_old'),
    )
    expect(toolMessage?.content[0]).toEqual({
      type: 'tool_result',
      callId: 'c_old',
      content: [{ type: 'text', text: expect.stringContaining('[tool result cleared: read-file') }],
      isError: false,
    })
    // Micro adoption is silent: no compaction frame, no turn failure.
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(0)
  })
})
