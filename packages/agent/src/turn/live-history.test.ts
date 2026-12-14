import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import { fold } from '../session/fold.js'
import { historyFromState } from '../session/history.js'
import { createRig, modelSession, ofType } from '../session/orchestrator-rig.js'
import { FakeToolRunner } from './testing.js'
import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'
import type { ScriptedStream, ScriptedStreamStep } from './testing.js'

/**
 * Live history equals recovered history (S-06 R15/E29, S-01 R4a 补): the
 * working history the turn machine appends after each tool round must have
 * the same shape `historyFromState` rebuilds from the folded log — ONE
 * assistant message per tool-call step (reasoning, text, tool calls in
 * order) followed by one `tool` message per call. Before this was fixed the
 * live second request dropped the step's reasoning while a recovered session
 * replayed it (DeepSeek 2026-12-04: live requests carried
 * `reasoning_content: ""` where recovery carried the reasoning).
 */

const T0 = TURN_TEST_EPOCH

/** Step-1 script (S-06 E29): reasoning, then answer text, then streamed calls. */
function step1Script(callIds: readonly string[]): ScriptedStream {
  const steps: ScriptedStreamStep[] = [
    { at: T0 + 100, event: { type: 'reasoning.delta', delta: 'why' } },
    { at: T0 + 200, event: { type: 'text.delta', delta: 'look' } },
  ]
  for (const callId of callIds) {
    steps.push(
      { at: T0 + 300, event: { type: 'tool_call.begin', callId, name: 'noop' } },
      { at: T0 + 300, event: { type: 'tool_call.delta', callId, argumentsDelta: '{"path":"."}' } },
      { at: T0 + 300, event: { type: 'tool_call.end', callId } },
    )
  }
  steps.push({ at: T0 + 300, event: { type: 'finish', reason: 'tool_calls' } })
  return { startAt: T0 + 100, steps }
}

/** Final step: plain text, no tool calls. */
function finalScript(): ScriptedStream {
  return {
    startAt: T0 + 400,
    steps: [
      { at: T0 + 500, event: { type: 'text.delta', delta: 'done' } },
      { at: T0 + 500, event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

/** A step whose reply is empty: it adds no message to any history. */
function emptyScript(): ScriptedStream {
  return { startAt: T0 + 600, steps: [{ at: T0 + 600, event: { type: 'finish', reason: 'stop' } }] }
}

describe('live history equals recovered history (S-06 R15/E29)', () => {
  it('the step-2 live request replays step 1 as reasoning + text + tool_call in ONE assistant message', async () => {
    const rig = createTestMachine({ scripts: [step1Script(['c_1']), finalScript()] })
    await rig.machine.start({ text: '试试' })
    expect(rig.chat.requests).toHaveLength(2)
    expect(rig.chat.requests[1]?.messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'why' },
        { type: 'text', text: 'look' },
        { type: 'tool_call', callId: 'c_1', name: 'noop', arguments: { path: '.' } },
      ],
    })
  })

  it('two tool calls of one step share that assistant message; one tool message each, in order', async () => {
    const rig = createTestMachine({
      scripts: [step1Script(['c_1', 'c_2']), finalScript()],
      runnerSteps: [
        { result: { ok: true, output: 'out-1' } },
        { result: { ok: true, output: 'out-2' } },
      ],
    })
    await rig.machine.start({ text: '试试' })
    expect(rig.chat.requests[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '试试' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'why' },
          { type: 'text', text: 'look' },
          { type: 'tool_call', callId: 'c_1', name: 'noop', arguments: { path: '.' } },
          { type: 'tool_call', callId: 'c_2', name: 'noop', arguments: { path: '.' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'out-1' }], isError: false }],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_2', content: [{ type: 'text', text: 'out-2' }], isError: false }],
      },
    ])
  })

  it('INVARIANT: the folded log replays exactly what the last live request sent (minus a leading system message)', async () => {
    // Runner frames carry the input/output the fold needs to rebuild the same
    // tool_call arguments and tool result the live path backfilled.
    const runner = new FakeToolRunner(new FakeClock(T0), [
      {
        start: [
          { type: 'tool.call.created', payload: { callId: 'c_1', tool: 'noop', effect: 'read', target: 'noop', input: { path: '.' } } },
          { type: 'tool.call.running', payload: { callId: 'c_1', tool: 'noop', effect: 'read', target: 'noop', input: { path: '.' } } },
        ],
        end: [
          { type: 'tool.call.completed', payload: { callId: 'c_1', tool: 'noop', effect: 'read', target: 'noop', durationMs: 5, summary: 'ran noop', output: 'done:noop' } },
        ],
        result: { ok: true, output: 'done:noop' },
      },
    ])
    const rig = await createRig({
      generateId: () => 's_1',
      runner,
      scripts: [step1Script(['c_1']), emptyScript()],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '试试' })
    // A steer item delivered at the round-1 boundary widens the live working
    // history before the second request — the DeepSeek 2026-12-04 scene.
    await rig.service.steer(sessionId, { text: '接着' })
    await started.done
    expect(ofType(rig.published, 'turn.completed')).toHaveLength(1)
    expect(rig.chat.requests).toHaveLength(2)
    // The step-2 reply is empty (adds no message), so the full fold of the
    // published frames must equal the second request's message list — the
    // same list a recovery/fork would seed from this log.
    const sent = rig.chat.requests[1]?.messages.filter(
      (message, index) => !(index === 0 && message.role === 'system'),
    )
    expect(historyFromState(fold(rig.published))).toEqual(sent)
  })
})
