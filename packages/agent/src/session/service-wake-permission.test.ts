import { describe, expect, it } from 'vitest'

import { FakeBackgroundExecPort, FakeTaskOutputReader } from '@infinia/v2-protocol'

import type { SessionService } from './service-orchestrator.js'
import { makeRecorder, makeReadFileTool, makeWriteFileTool } from '../tools/testing.js'
import { ToolRegistry } from '../tools/index.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStreamStep, ScriptedStream } from '../turn/testing.js'
import { createRig, modelSession, ofType, plainScript, T0_MS } from './orchestrator-rig.js'

/**
 *specs/turn R42〔2026-12-30 补 · 安全审查〕E63 + specs/permission R26/E27:
 * the background-task completion wake starts a turn with no user input. On
 * such an unattended turn (sandbox `workspace-write`) a `write-file` call
 * resolves to `ask` — with no connected client the broker fails closed and
 * the call is denied — while the same call in a typed user turn resolves
 * `allow` and executes. A read stays `allow` in both. The `origin` marker
 * rides `turn.started.input` (`notification` on the wake path, `user` on
 * typed entries) and does not leak into the next user turn.
 */

function callScript(startAt: number, callId: string, name: string, args: Record<string, unknown>): ScriptedStream {
  const steps: ScriptedStreamStep[] = [
    { at: startAt, event: { type: 'tool_call.begin', callId, name } },
    { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: JSON.stringify(args) } },
    { at: startAt, event: { type: 'tool_call.end', callId } },
    { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
  ]
  return { startAt, steps }
}

function holdScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, holdUntilAbort: true }] }
}

/** Rig with the two file tools, workspace-write settings default and the
 * background ports wired; the task registry exists per session runtime. */
async function makeRig(readerFile = 'build ok\n') {
  const exec = new FakeBackgroundExecPort()
  const reader = new FakeTaskOutputReader(readerFile)
  const recorder = makeRecorder()
  const registry = new ToolRegistry()
  registry.register(makeWriteFileTool(recorder))
  registry.register(makeReadFileTool(recorder))
  const rig = await createRig({
    registry,
    defaultSandbox: () => 'workspace-write',
    backgroundExec: exec,
    taskOutputReader: reader,
  })
  const sessionId = await modelSession(rig)
  return { ...rig, exec, recorder, sessionId }
}

function startTask(rig: Awaited<ReturnType<typeof makeRig>>, toolCallId: string): void {
  const registry = rig.service.taskHub?.registryFor(rig.sessionId)
  expect(registry).toBeDefined()
  registry?.start({ toolCallId, command: 'npm run build', env: {}, cwd: '' })
}

describe('unattended wake turns (specs/turn R42 补 E63, specs/permission R26)', () => {
  it('the wake turn input carries origin notification; the user turn carries user', async () => {
    const rig = await makeRig('done\n')
    rig.chat.enqueue(plainScript(T0_MS + 100))
    rig.chat.enqueue(plainScript(T0_MS + 300))
    await rig.service.startTurn(rig.sessionId, { text: '随便聊聊' }).then((started) => started.done)
    startTask(rig, 'c_bg')
    rig.exec.exit('task_1', 0)
    await waitFor(() => ofType(rig.published, 'turn.started').length === 2)
    const started = ofType(rig.published, 'turn.started')
    expect(started[0]?.payload.input?.origin).toBe('user')
    expect(started[1]?.payload.input?.origin).toBe('notification')
    expect(started[1]?.payload.input?.text).toContain('<task-notification>')
    await waitFor(() => rig.service.get(rig.sessionId).status === 'idle')
  })

  it('E63a: write-file in a user turn allows and executes (no approval)', async () => {
    const rig = await makeRig()
    rig.chat.enqueue(callScript(T0_MS + 100, 'c_1', 'write-file', { path: 'a.txt', content: 'hi' }))
    rig.chat.enqueue(plainScript(T0_MS + 300))
    await rig.service.startTurn(rig.sessionId, { text: '帮我写文件' }).then((started) => started.done)
    expect(ofType(rig.published, 'approval.requested')).toHaveLength(0)
    expect(ofType(rig.published, 'tool.call.completed')).toHaveLength(1)
    expect(rig.recorder.calls).toEqual(['a.txt'])
  })

  it('E63b: the same write-file in a wake turn resolves ask and fails closed', async () => {
    const rig = await makeRig()
    // The wake turn asks the model to write; with no connected client the
    // pending approval fails closed at the 120 s deadline (R16).
    rig.chat.enqueue(callScript(T0_MS + 1000, 'c_w', 'write-file', { path: 'wake.txt', content: 'x' }))
    rig.chat.enqueue(plainScript(T0_MS + 3000))
    startTask(rig, 'c_bg')
    rig.exec.exit('task_1', 0)
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    // Nothing executed while parked: the unattended write never auto-allows.
    expect(rig.recorder.calls).toEqual([])
    const requested = ofType(rig.published, 'approval.requested')[0]
    expect(requested?.payload.callId).toBe('c_w')
    rig.clock.advance(120_000)
    await waitFor(() => rig.service.get(rig.sessionId).status === 'idle')
    const resolved = ofType(rig.published, 'approval.resolved')[0]
    expect(resolved?.payload).toMatchObject({ decision: 'deny', by: 'timeout' })
    const failed = ofType(rig.published, 'tool.call.failed')[0]
    expect(failed?.payload.error.code).toBe('PERMISSION_DENIED')
    expect(failed?.payload.effect).toBe('write')
    // The file was never written and the turn still completed.
    expect(rig.recorder.calls).toEqual([])
    expect(rig.chat.requests.length).toBeGreaterThanOrEqual(2)
  })

  it('E63c: a read in a wake turn stays allow (no approval)', async () => {
    const rig = await makeRig()
    rig.chat.enqueue(callScript(T0_MS + 1000, 'c_r', 'read-file', { path: 'src/index.ts' }))
    rig.chat.enqueue(plainScript(T0_MS + 3000))
    startTask(rig, 'c_bg')
    rig.exec.exit('task_1', 0)
    // The wake turn runs the read; it auto-allows and completes.
    await waitFor(() => ofType(rig.published, 'tool.call.completed').length === 1)
    expect(ofType(rig.published, 'approval.requested')).toHaveLength(0)
    expect(rig.recorder.calls).toEqual(['src/index.ts'])
    await waitFor(() => rig.service.get(rig.sessionId).status === 'idle')
  })

  it('E63d: a queued wake keeps the tightening after the busy turn ends', async () => {
    const rig = await makeRig()
    rig.chat.enqueue(holdScript(T0_MS + 100)) // the user turn, held open
    rig.chat.enqueue(callScript(T0_MS + 2000, 'c_q', 'write-file', { path: 'q.txt', content: 'x' }))
    rig.chat.enqueue(plainScript(T0_MS + 4000))
    const done = await rig.service.startTurn(rig.sessionId, { text: '先聊着' })
    await waitFor(() => rig.service.get(rig.sessionId).status === 'running')

    startTask(rig, 'c_bg')
    rig.exec.exit('task_1', 0)
    await waitFor(() => ofType(rig.published, 'turn.queued').length === 1)

    rig.service.cancelTurn(rig.sessionId)
    await done.done.catch(() => {})
    // The queued notification turn starts and its write-file asks.
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    const wakeStarted = ofType(rig.published, 'turn.started').at(-1)
    expect(wakeStarted?.payload.input?.origin).toBe('notification')
    rig.clock.advance(120_000)
    await waitFor(() => rig.service.get(rig.sessionId).status === 'idle')
    expect(rig.recorder.calls).toEqual([])
  })

  it('E63e: the tightening does not leak into the next user turn', async () => {
    const rig = await makeRig()
    // Wake turn with a write call, denied fail-closed.
    rig.chat.enqueue(callScript(T0_MS + 1000, 'c_w', 'write-file', { path: 'wake.txt', content: 'x' }))
    rig.chat.enqueue(plainScript(T0_MS + 3000))
    startTask(rig, 'c_bg')
    rig.exec.exit('task_1', 0)
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    rig.clock.advance(120_000)
    await waitFor(() => rig.service.get(rig.sessionId).status === 'idle')

    // The next typed user turn with the same call auto-allows again.
    rig.chat.enqueue(callScript(T0_MS + 4000, 'c_u', 'write-file', { path: 'later.txt', content: 'y' }))
    rig.chat.enqueue(plainScript(T0_MS + 6000))
    await rig.service.startTurn(rig.sessionId, { text: '再写一次' }).then((started) => started.done)
    expect(ofType(rig.published, 'approval.requested')).toHaveLength(1) // only the wake one
    expect(rig.recorder.calls).toEqual(['later.txt'])
  })
})
