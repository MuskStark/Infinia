import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'
import type { Event, StorePort } from '@infinia/v2-protocol'

import { FakeToolRunner, ScriptedChatPort, TURN_TEST_EPOCH, waitFor } from '../turn/testing.js'
import type { FakeRunnerStep, ScriptedStream } from '../turn/testing.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { SessionService } from './service-orchestrator.js'
import { plainScript, toolScript } from './orchestrator-rig.js'

/** A line store whose appends can be switched to failing mid-turn. */
class FlakyStore extends MemoryLineStore {
  failing = false

  override async append(sessionId: string, event: Parameters<StorePort['append']>[1]): Promise<number> {
    if (this.failing) throw new Error('disk full')
    return super.append(sessionId, event)
  }
}

interface FailRig {
  store: FlakyStore
  service: SessionService
  published: Event[]
  chat: ScriptedChatPort
}

async function createFailRig(runner: FakeToolRunner, scripts: ScriptedStream[]): Promise<FailRig> {
  const clock = new FakeClock(TURN_TEST_EPOCH)
  const store = new FlakyStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock, scripts)
  const published: Event[] = []
  const service = new SessionService({
    logs,
    store,
    chat,
    clock,
    runner,
    catalog: [{ id: 'test-model', contextWindow: 200000, maxOutput: 4096 }],
    publish: (event) => {
      published.push(event)
    },
  })
  return { store, service, published, chat }
}

const read = (callId: string, hold: boolean): FakeRunnerStep => ({
  hold,
  start: [
    { type: 'tool.call.created', payload: { callId, tool: 'read', effect: 'read', target: 'src/a.ts' } },
    { type: 'tool.call.running', payload: { callId, tool: 'read', effect: 'read', target: 'src/a.ts' } },
  ],
})

async function modelSession(rig: FailRig): Promise<string> {
  const state = await rig.service.createSession()
  await rig.service.update(state.id, { model: 'test-model' })
  return state.id
}

describe('append failures and removal while a turn runs (S-04 R7/R21, code review 2026-12-13)', () => {
  it('R7: a frame that fails to append mid-turn cancels the turn — no tool runs on', async () => {
    const script: ScriptedStream = {
      steps: [
        { event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
        { event: { type: 'tool_call.end', callId: 'c_1' } },
        { event: { type: 'tool_call.begin', callId: 'c_2', name: 'read' } },
        { event: { type: 'tool_call.end', callId: 'c_2' } },
        { event: { type: 'finish', reason: 'tool_calls' } },
      ],
    }
    const runner = new FakeToolRunner(new FakeClock(TURN_TEST_EPOCH), [read('c_1', true), read('c_2', true)])
    const rig = await createFailRig(runner, [script, plainScript(0)])
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '读两个文件' })
    await waitFor(() => runner.calls.length === 1)
    // The next frame (c_1's completion) cannot be written: the approval and
    // tool frames of the rest of the turn could never reach the log either.
    rig.store.failing = true
    runner.release()
    const outcome = await started.done
    expect(outcome.status).toBe('cancelled')
    expect(runner.signals.every((signal) => signal.aborted)).toBe(true)
    expect(rig.chat.requests).toHaveLength(1)
    // The terminal frame cannot be written either, so the folded status stays
    // what the log last recorded (R10 closes it on the next load); every
    // further turn is refused.
    await expect(rig.service.startTurn(sessionId, { text: '再来' })).rejects.toThrowError(
      expect.objectContaining({ code: 'SESSION_LOG_CORRUPT' }),
    )
  })

  it('R21: after remove, the winding-down turn writes nothing back into the log', async () => {
    const runner = new FakeToolRunner(new FakeClock(TURN_TEST_EPOCH), [read('c_1', true)])
    const rig = await createFailRig(runner, [toolScript(0, 'c_1'), plainScript(0)])
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '读一个文件' })
    await waitFor(() => runner.calls.length === 1)
    await rig.service.queue(sessionId, { text: '排队的' })
    await rig.service.remove(sessionId)
    const deletedAt = rig.published.length
    runner.release()
    await started.done
    await new Promise((resolve) => setTimeout(resolve, 20))
    // The log was dropped and the late `turn.cancelled` did not recreate it.
    expect(rig.store.rawLog(sessionId)).toBe('')
    expect(rig.published.slice(deletedAt)).toEqual([])
    expect(rig.chat.requests).toHaveLength(1)
  })
})
