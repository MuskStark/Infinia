import { z } from 'zod'

import { describe, expect, it } from 'vitest'

import { registerSystemTools } from '../tools/system/index.js'
import { snapshotToChatTools, ToolRegistry } from '../tools/index.js'
import type { ToolRegistry as ToolRegistryType } from '../tools/index.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { createRig, ofType, T0_MS } from './orchestrator-rig.js'

/**
 * Session sandbox wiring (walkthrough defect 1, card item 4): a session whose
 * record carries no sandbox follows the settings default `chat.defaultSandbox`
 * (S-14) for BOTH the permission decision and the tool-port pruning, and only
 * falls back to `read-only` when no default is available. The HTTP resource
 * always rendered `workspace-write`, so the old hardcoded read-only fallback
 * decided and pruned as read-only while the UI showed 工作区可写.
 */

const execScript = (startAt: number, callId = 'c_1'): ScriptedStream => ({
  startAt,
  steps: [
    { at: startAt, event: { type: 'tool_call.begin', callId, name: 'run-command' } },
    // `make build` stays execute-class under the dynamic command policy
    // (builtin.md「动态能力」〔2026-12-04 补〕) — a readonly command like
    // `echo hi` would auto-allow and never reach the approval flow these
    // tests exercise.
    { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: '{"command":"make build"}' } },
    { at: startAt, event: { type: 'tool_call.end', callId } },
    { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
  ],
})

const textScript = (startAt: number): ScriptedStream => ({
  startAt,
  steps: [
    { at: startAt, event: { type: 'text.delta', delta: '完成' } },
    { at: startAt, event: { type: 'finish', reason: 'stop' } },
  ],
})

/** The real system batch over the rig's FakeExecPort (run-command included). */
function execRegistry(): { registry: ToolRegistryType; tools: ReturnType<typeof snapshotToChatTools> } {
  const registry = new ToolRegistry()
  registerSystemTools(registry, { execEnv: { PATH: '/usr/bin:/bin' } })
  return { registry, tools: snapshotToChatTools(registry.snapshot()) }
}

interface SandboxRigOptions {
  defaultSandbox?: () => 'read-only' | 'workspace-write' | 'full-access' | null
}

async function sandboxRig(options: SandboxRigOptions = {}) {
  const { registry, tools } = execRegistry()
  return createRig({
    registry,
    tools,
    scripts: [execScript(T0_MS + 100), textScript(T0_MS + 200)],
    catalog: [{ id: 'test-model', contextWindow: 200000, maxOutput: 4096 }],
    ...(options.defaultSandbox !== undefined ? { defaultSandbox: options.defaultSandbox } : {}),
  })
}

/** A session whose record deliberately carries NO sandbox patch (the UI path). */
async function defaultSandboxSession(rig: Awaited<ReturnType<typeof sandboxRig>>): Promise<string> {
  const state = await rig.service.createSession()
  await rig.service.update(state.id, { model: 'test-model' })
  return state.id
}

describe('SessionService sandbox default (chat.defaultSandbox, S-14)', () => {
  it('a default-sandbox (workspace-write) session runs the approved command through the real exec port', async () => {
    const rig = await sandboxRig({ defaultSandbox: () => 'workspace-write' })
    const sessionId = await defaultSandboxSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '跑一条命令' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    const approval = ofType(rig.published, 'approval.requested')[0]
    expect(approval?.payload.reason).toContain('workspace-write')
    expect(rig.service.resolveApproval('a_1', 'allow-once')).toBe(true)
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    // The pruning must match the decision: the command reaches the exec port.
    expect(rig.exec.calls.map((call) => call.command)).toEqual(['make build'])
    expect(ofType(rig.published, 'tool.call.completed')).toHaveLength(1)
    expect(ofType(rig.published, 'tool.call.failed')).toHaveLength(0)
  })

  it('the approval sandbox named in the reason follows a mid-session PATCH', async () => {
    const rig = await sandboxRig({ defaultSandbox: () => 'read-only' })
    const sessionId = await defaultSandboxSession(rig)
    await rig.service.update(sessionId, { sandbox: 'full-access' })
    const started = await rig.service.startTurn(sessionId, { text: '跑一条命令' })
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    // full-access allows execute/workspace outright: no approval, real exec.
    expect(ofType(rig.published, 'approval.requested')).toHaveLength(0)
    expect(rig.exec.calls.map((call) => call.command)).toEqual(['make build'])
  })

  it('without a settings default the session falls back to read-only (exec stays pruned)', async () => {
    const rig = await sandboxRig()
    const sessionId = await defaultSandboxSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '跑一条命令' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    expect(rig.service.resolveApproval('a_1', 'allow-once')).toBe(true)
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    // User rule allow-once passed the gate, but the read-only fence holds.
    // 〔2026-12-13 补 · 代码审查〕the fence is a denial, not a crash.
    expect(rig.exec.calls).toHaveLength(0)
    expect(ofType(rig.published, 'tool.call.failed')[0]?.payload.error).toMatchObject({
      code: 'PERMISSION_DENIED',
      message: expect.stringContaining('read-only sandbox'),
    })
  })
})
