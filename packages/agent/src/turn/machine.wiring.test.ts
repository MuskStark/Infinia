import { FakeClock } from '@infinia/v2-protocol'
import type { ChatTool } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { createRig, modelSession, plainScript, toolScript, T0_MS } from '../session/orchestrator-rig.js'
import { DEFAULT_MAX_TOOL_ROUNDS, DEFAULT_WALL_CLOCK_LIMIT_MS } from './types.js'
import { createTestMachine, FakeToolRunner, TURN_TEST_EPOCH, waitFor } from './testing.js'
import type { ScriptedStream } from './testing.js'

/**
 * Small wiring rules (E30/E31 + R9/R10 defaults):
 * - C1/R32: the machine re-resolves the tool list before EVERY model request,
 *   so tools registered after session creation (MCP projections) are offered
 *   on the next round — `resolveTools` always hands the machine a resolver.
 * - C2/R6 (S-06 R19): vendor-reported `cachedInputTokens`/`reasoningTokens`
 *   ride the round's usage into `usage.updated` and accumulate on the turn.
 * - C3/R9/R10 (2026-12-04 decision): defaults raised to 200 rounds and a
 *   60-minute wall clock.
 */

const T0 = TURN_TEST_EPOCH

const readTool: ChatTool = { name: 'read', description: 'read a file', parameters: { type: 'object' } }
const fetchTool: ChatTool = { name: 'fetch', description: 'fetch a url', parameters: { type: 'object' } }

function toolRound(callId: string, startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

describe('per-request tool resolution (C1/R32/E31)', () => {
  it('E31: the machine re-resolves the tool list before each model request', async () => {
    const tools: ChatTool[] = [readTool]
    const rig = createTestMachine({
      tools: () => [...tools],
      scripts: [toolRound('c_1', T0 + 100), toolRound('c_2', T0 + 200), { startAt: T0 + 300, steps: [] }],
      runnerSteps: [{ hold: true }, {}],
    })
    const promise = rig.machine.start({ text: '第一问' })
    await waitFor(() => rig.runner.calls.length === 1)
    expect(rig.chat.requests[0]?.tools).toEqual([readTool])
    tools.push(fetchTool) // MCP projection registers mid-turn
    rig.runner.release()
    const outcome = await promise
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests[1]?.tools).toEqual([readTool, fetchTool])
  })

  it('E31: a tool registered after session creation is offered on the next round', async () => {
    // The session wiring passes the STATIC array form; the orchestrator must
    // still hand the machine a resolver, so the mutation is visible live.
    const tools: ChatTool[] = [readTool]
    const runner = new FakeToolRunner(new FakeClock(T0_MS), [{ hold: true }])
    const rig = await createRig({
      tools,
      runner,
      scripts: [toolScript(T0_MS + 100, 'c_1'), plainScript(T0_MS + 200)],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '第一问' })
    await waitFor(() => runner.calls.length === 1)
    expect(rig.chat.requests[0]?.tools).toEqual([readTool])
    tools.push(fetchTool)
    runner.release()
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests[1]?.tools).toEqual([readTool, fetchTool])
  })
})

describe('usage breakdown pass-through (C2/R6, S-06 R19, E30)', () => {
  it('E30: cachedInputTokens/reasoningTokens ride into usage.updated and accumulate', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 100,
          steps: [
            { at: T0 + 100, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
            { at: T0 + 100, event: { type: 'tool_call.end', callId: 'c_1' } },
            {
              at: T0 + 100,
              event: {
                type: 'usage',
                usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 64, reasoningTokens: 8 },
              },
            },
            { at: T0 + 100, event: { type: 'finish', reason: 'tool_calls' } },
          ],
        },
        {
          startAt: T0 + 200,
          steps: [
            { at: T0 + 200, event: { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } } },
            { at: T0 + 200, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
    })
    const outcome = await rig.machine.start({ text: '两轮' })
    expect(outcome.status).toBe('completed')
    // Round 1: the vendor breakdown is present verbatim.
    const updated = rig.frames.filter(
      (frame): frame is Extract<typeof frame, { type: 'usage.updated' }> => frame.type === 'usage.updated',
    )
    expect(updated).toHaveLength(2)
    expect(updated[0]?.payload).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      contextWindow: 200000,
      cachedInputTokens: 64,
      reasoningTokens: 8,
    })
    // Round 2: cumulative totals; the breakdown sums over defined values only.
    expect(updated[1]?.payload).toEqual({
      inputTokens: 110,
      outputTokens: 25,
      contextWindow: 200000,
      cachedInputTokens: 64,
      reasoningTokens: 8,
    })
    // turn.completed usage accumulates on the same terms.
    expect(outcome.usage).toEqual({ inputTokens: 110, outputTokens: 25, cachedInputTokens: 64, reasoningTokens: 8 })
  })
})

describe('turn limits defaults (C3/R9/R10, 2026-12-04 decision)', () => {
  it('the defaults are 200 tool rounds and a 60-minute wall clock', () => {
    expect(DEFAULT_MAX_TOOL_ROUNDS).toBe(200)
    expect(DEFAULT_WALL_CLOCK_LIMIT_MS).toBe(3_600_000)
  })
})
