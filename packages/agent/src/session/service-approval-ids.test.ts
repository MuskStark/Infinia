import { describe, expect, it } from 'vitest'

import { registerSystemTools } from '../tools/system/index.js'
import { snapshotToChatTools, ToolRegistry } from '../tools/index.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { createRig, ofType, T0_MS } from './orchestrator-rig.js'

/**
 * Approval ids are addressed by `POST /api/v1/approvals/:id` with no session
 * in the URL, so they must be unique across the sessions of one host: two
 * sessions waiting at once both produced `a_1`, and resolving "the" `a_1`
 * settled whichever session the orchestrator visited first — the approval the
 * user answered in session B could release the command waiting in session A.
 */

const execScript = (startAt: number): ScriptedStream => ({
  startAt,
  steps: [
    { at: startAt, event: { type: 'tool_call.begin', callId: 'c_1', name: 'run-command' } },
    { at: startAt, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"command":"make build"}' } },
    { at: startAt, event: { type: 'tool_call.end', callId: 'c_1' } },
    { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
  ],
})

const textScript: ScriptedStream = {
  startAt: T0_MS + 300,
  steps: [{ at: T0_MS + 300, event: { type: 'finish', reason: 'stop' } }],
}

async function approvalRig() {
  const registry = new ToolRegistry()
  registerSystemTools(registry, { execEnv: { PATH: '/usr/bin:/bin' } })
  const rig = await createRig({
    registry,
    tools: snapshotToChatTools(registry.snapshot()),
    // Each session's second round (after its approval) finishes with text.
    scripts: [
      execScript(T0_MS + 100),
      execScript(T0_MS + 100),
      textScript,
      textScript,
    ],
    catalog: [{ id: 'test-model', contextWindow: 200000, maxOutput: 4096 }],
    defaultSandbox: () => 'workspace-write',
  })
  const sessionA = await rig.service.createSession()
  await rig.service.update(sessionA.id, { model: 'test-model' })
  const sessionB = await rig.service.createSession()
  await rig.service.update(sessionB.id, { model: 'test-model' })
  return { rig, sessionA: sessionA.id, sessionB: sessionB.id }
}

describe('SessionService approval ids across sessions', () => {
  it('two sessions waiting at once carry distinct approval ids', async () => {
    const { rig, sessionA, sessionB } = await approvalRig()
    const startedA = await rig.service.startTurn(sessionA, { text: 'A 跑一条命令' })
    const startedB = await rig.service.startTurn(sessionB, { text: 'B 跑一条命令' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 2)
    const ids = ofType(rig.published, 'approval.requested').map((event) => event.payload.approvalId)
    expect(new Set(ids).size).toBe(2)

    // Answering B's approval settles B only; A keeps waiting for its own.
    const idB = ofType(rig.published, 'approval.requested').find((event) => event.sessionId === sessionB)
    expect(idB).toBeDefined()
    expect(rig.service.resolveApproval(idB?.payload.approvalId ?? '', 'allow-once')).toBe(true)
    const outcomeB = await startedB.done
    expect(outcomeB.status).toBe('completed')
    const resolved = ofType(rig.published, 'approval.resolved')
    expect(resolved).toHaveLength(1)
    expect(resolved[0]?.sessionId).toBe(sessionB)
    expect(rig.service.resolveApproval('a_1', 'deny')).toBe(true)
    void (await startedA.done)
  })
})
