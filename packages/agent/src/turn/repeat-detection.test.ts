import { describe, expect, it } from 'vitest'

import { createTestMachine, TURN_TEST_EPOCH, waitFor } from './testing.js'
import type { ScriptedStream } from './testing.js'

/**
 * R31 (E28/E29): consecutive identical executed calls — key
 * `toolName + stableJson(input)` — surface a model-visible `<system-reminder>`
 * appended to the 3rd call's tool result content. No event frame changes, no
 * new event types, and the turn is never hard-stopped. The streak resets on a
 * different key and on new user input entering the turn.
 */

const T0 = TURN_TEST_EPOCH

const REMINDER =
  '<system-reminder>You have called read with identical arguments 3 times in a row and got the same result. Do not repeat it; change the arguments or take a different approach.</system-reminder>'

/** One round asking for the `read` tool with the given JSON arguments text. */
function callScript(callId: string, argumentsText: string, startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
      { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: argumentsText } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

function finalScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

describe('repeated-call reminder (S-01 R31/E28–E29)', () => {
  it('E28: three identical calls append the reminder to the 3rd result only', async () => {
    const rig = createTestMachine({
      scripts: [
        callScript('c_1', '{"path":"a.ts"}', T0 + 100),
        callScript('c_2', '{"path":"a.ts"}', T0 + 200),
        callScript('c_3', '{"path":"a.ts"}', T0 + 300),
        finalScript(T0 + 400),
      ],
    })
    const outcome = await rig.machine.start({ text: '循环读文件' })
    expect(outcome.status).toBe('completed')

    // The 4th round's request carries the whole backfilled history.
    const request = rig.chat.requests[3]
    const toolMessages = request?.messages.filter((message) => message.role === 'tool') ?? []
    expect(toolMessages).toHaveLength(3)
    expect(toolMessages[0]?.content).toEqual([
      { type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'done:read' }], isError: false },
    ])
    expect(toolMessages[1]?.content).toEqual([
      { type: 'tool_result', callId: 'c_2', content: [{ type: 'text', text: 'done:read' }], isError: false },
    ])
    expect(toolMessages[2]?.content).toEqual([
      {
        type: 'tool_result',
        callId: 'c_3',
        content: [{ type: 'text', text: 'done:read' }, { type: 'text', text: REMINDER }],
        isError: false,
      },
    ])

    // No frame carries the reminder — no new event type, frames untouched.
    expect(JSON.stringify(rig.frames)).not.toContain('system-reminder')
    // All three calls were still judged and executed; the turn completed.
    expect(rig.runner.calls.map((call) => call.callId)).toEqual(['c_1', 'c_2', 'c_3'])
  })

  it('E28: two identical calls then a different one never inject the reminder', async () => {
    const rig = createTestMachine({
      scripts: [
        callScript('c_1', '{"path":"a.ts"}', T0 + 100),
        callScript('c_2', '{"path":"a.ts"}', T0 + 200),
        callScript('c_3', '{"path":"b.ts"}', T0 + 300),
        finalScript(T0 + 400),
      ],
    })
    const outcome = await rig.machine.start({ text: '读两个文件' })
    expect(outcome.status).toBe('completed')
    const request = rig.chat.requests[3]
    const toolMessages = request?.messages.filter((message) => message.role === 'tool') ?? []
    expect(toolMessages).toHaveLength(3)
    for (const message of toolMessages) {
      expect(message.content).toHaveLength(1)
    }
    expect(JSON.stringify(rig.chat.requests)).not.toContain('system-reminder')
  })

  it('E29: the same call again after new user input does not inject the reminder', async () => {
    const rig = createTestMachine({
      scripts: [
        callScript('c_1', '{"path":"a.ts"}', T0 + 100),
        callScript('c_2', '{"path":"a.ts"}', T0 + 200),
        callScript('c_3', '{"path":"a.ts"}', T0 + 300),
        finalScript(T0 + 400),
      ],
      runnerSteps: [{ hold: true }, {}, {}],
    })
    const promise = rig.machine.start({ text: '第一问' })
    await waitFor(() => rig.runner.calls.length === 1)
    // New user input enters the turn while c_1 executes; it takes effect at
    // the next model boundary and resets the streak.
    await rig.machine.steer({ text: '换个思路' })
    rig.runner.release()
    const outcome = await promise
    expect(outcome.status).toBe('completed')

    // The steered input drained after c_1's result, before round 2.
    const request = rig.chat.requests[3]
    const toolMessages = request?.messages.filter((message) => message.role === 'tool') ?? []
    expect(toolMessages).toHaveLength(3)
    for (const message of toolMessages) {
      expect(message.content).toHaveLength(1)
    }
    const userTexts = request?.messages
      .filter((message) => message.role === 'user')
      .flatMap((message) => message.content)
      .filter((part) => part.type === 'text')
      .map((part) => (part.type === 'text' ? part.text : ''))
    expect(userTexts).toContain('换个思路')
    expect(JSON.stringify(rig.chat.requests)).not.toContain('system-reminder')
  })
})
