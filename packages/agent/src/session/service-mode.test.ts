import { describe, expect, it } from 'vitest'

import { ToolRegistry } from '../tools/index.js'
import { makeRecorder, makeWriteFileTool } from '../tools/testing.js'
import { createEnterPlanModeTool, createExitPlanModeTool } from '../tools/plan-mode/index.js'
import type { SessionModePortSource } from '../tools/plan-mode/port.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { SessionService } from './service-orchestrator.js'
import { foldEvent, initialState } from './fold.js'
import { createRig, modelSession, ofType, plainScript, T0_MS } from './orchestrator-rig.js'

/**
 * Session mode (S-04 R25 / E22, specs/tools/builtin.md enter/exit-plan-mode,
 * turn/SPEC.md E58; design reference ZCode `tool/16-plan-mode.md`): the mode
 * folds from `session.updated` patches, PATCH passes through, and the two
 * plan-mode tools switch it through the same append→publish path while their
 * own tool.call.* frames stay ordinary.
 */

const iso = (ms: number): string => new Date(ms).toISOString()

/** One tool-call round script with arguments, followed by a plain closer. */
function callScript(startAt: number, callId: string, name: string, args: Record<string, unknown>): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId, name } },
      { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: JSON.stringify(args) } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

/** Registry with both plan-mode tools over a late-bound session service. */
function planRegistry(): { registry: ToolRegistry; bind: (service: SessionService) => void } {
  let service: SessionService | null = null
  const source: SessionModePortSource = {
    portFor: (sessionId) => ({
      get: () => service?.get(sessionId).mode ?? 'default',
      set: async (mode) => {
        await service?.update(sessionId, { mode })
      },
    }),
  }
  const registry = new ToolRegistry()
  registry.register(createEnterPlanModeTool(source))
  registry.register(createExitPlanModeTool(source))
  return { registry, bind: (bound) => { service = bound } }
}

describe('session mode fold (S-04 R25)', () => {
  it('E22: enum patches set the mode; other values are ignored; initial is null', () => {
    const state = initialState()
    expect(state.mode).toBeNull()
    const frame = (patch: Record<string, unknown>) => ({
      seq: 2,
      ts: iso(T0_MS),
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated' as const,
      payload: { sessionId: 's_1', patch },
    })
    foldEvent(state, frame({ mode: 'plan' }))
    expect(state.mode).toBe('plan')
    foldEvent(state, frame({ mode: 'default' }))
    expect(state.mode).toBe('default')
    foldEvent(state, frame({ mode: 'extreme' }))
    expect(state.mode).toBe('default')
    foldEvent(state, frame({}))
    expect(state.mode).toBe('default')
  })
})

describe('session PATCH passthrough (S-04 R25 / E22)', () => {
  it('update(mode) appends session.updated and folds the field', async () => {
    const rig = await createRig()
    const sessionId = await modelSession(rig)
    expect(rig.service.get(sessionId).mode).toBeNull()

    await rig.service.update(sessionId, { mode: 'plan' })
    const patches = ofType(rig.published, 'session.updated').map((event) => event.payload.patch)
    expect(patches.some((patch) => patch['mode'] === 'plan')).toBe(true)
    expect(rig.service.get(sessionId).mode).toBe('plan')

    await rig.service.update(sessionId, { mode: 'default' })
    expect(rig.service.get(sessionId).mode).toBe('default')
  })
})

describe('enter-plan-mode through the session pipeline (builtin.md)', () => {
  it('the tool call patches the session to plan; the frame lands before completed', async () => {
    const { registry, bind } = planRegistry()
    const rig = await createRig({
      registry,
      defaultSandbox: () => 'workspace-write',
      scripts: [callScript(T0_MS + 100, 'c_1', 'enter-plan-mode', {}), plainScript(T0_MS + 200)],
    })
    bind(rig.service)
    const sessionId = await modelSession(rig)

    await rig.service.startTurn(sessionId, { text: '规划一下' }).then((started) => started.done)
    const updated = ofType(rig.published, 'session.updated').find(
      (event) => event.payload.patch['mode'] === 'plan',
    )
    expect(updated).toBeDefined()
    const completed = ofType(rig.published, 'tool.call.completed')[0]
    expect(completed).toBeDefined()
    expect(updated !== undefined && completed !== undefined && updated.seq < completed.seq).toBe(true)
    expect(completed?.payload.output).toEqual({
      previousMode: 'default',
      mode: 'plan',
      message: 'plan mode active',
    })
    expect(rig.service.get(sessionId).mode).toBe('plan')
  })
})

describe('exit-plan-mode needs approval and restores default (builtin.md)', () => {
  it('ask flows to the broker; the approval restores default mode', async () => {
    const { registry, bind } = planRegistry()
    const rig = await createRig({
      registry,
      defaultSandbox: () => 'workspace-write',
      scripts: [
        callScript(T0_MS + 100, 'c_1', 'exit-plan-mode', { plan: '1. 探索\n2. 实现' }),
        plainScript(T0_MS + 300),
      ],
    })
    bind(rig.service)
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { mode: 'plan' })

    const started = await rig.service.startTurn(sessionId, { text: '交计划' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length > 0)
    const requested = ofType(rig.published, 'approval.requested')[0]
    expect(requested?.payload.title).toContain('exit-plan-mode')
    expect(rig.service.get(sessionId).mode).toBe('plan')

    expect(requested !== undefined && rig.service.resolveApproval(requested.payload.approvalId, 'allow-once')).toBe(true)
    await started.done
    const completed = ofType(rig.published, 'tool.call.completed')[0]
    expect(completed?.payload.output).toEqual({
      plan: '1. 探索\n2. 实现',
      previousMode: 'plan',
      mode: 'default',
      message: 'plan approved; mode restored to default',
    })
    const restored = ofType(rig.published, 'session.updated').find(
      (event) => event.payload.patch['mode'] === 'default',
    )
    expect(restored).toBeDefined()
    expect(restored !== undefined && completed !== undefined && restored.seq < completed.seq).toBe(true)
    expect(rig.service.get(sessionId).mode).toBe('default')
  })

  it('a denied approval keeps the session in plan', async () => {
    const { registry, bind } = planRegistry()
    const rig = await createRig({
      registry,
      defaultSandbox: () => 'workspace-write',
      scripts: [
        callScript(T0_MS + 100, 'c_1', 'exit-plan-mode', { plan: '1. 探索' }),
        plainScript(T0_MS + 300),
      ],
    })
    bind(rig.service)
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { mode: 'plan' })

    const started = await rig.service.startTurn(sessionId, { text: '交计划' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length > 0)
    const requested = ofType(rig.published, 'approval.requested')[0]
    expect(requested !== undefined && rig.service.resolveApproval(requested.payload.approvalId, 'deny')).toBe(true)
    await started.done
    const failed = ofType(rig.published, 'tool.call.failed')[0]
    expect(failed?.payload.error.code).toBe('PERMISSION_DENIED')
    expect(rig.service.get(sessionId).mode).toBe('plan')
  })
})

describe('plan turn integration (turn/SPEC.md E58, S-03 R23)', () => {
  it('write-file is denied with the plan message and the turn continues', async () => {
    const registry = new ToolRegistry()
    const recorder = makeRecorder()
    registry.register(makeWriteFileTool(recorder))
    const rig = await createRig({
      registry,
      defaultSandbox: () => 'workspace-write',
      scripts: [
        callScript(T0_MS + 100, 'c_1', 'write-file', { path: 'a.txt', content: 'hi' }),
        plainScript(T0_MS + 300),
      ],
    })
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { mode: 'plan' })

    const outcome = await rig.service.startTurn(sessionId, { text: '帮我写文件' }).then((started) => started.done)
    expect(outcome.status).toBe('completed')
    const failed = ofType(rig.published, 'tool.call.failed')
    expect(failed).toHaveLength(1)
    const firstFailed = failed[0]
    expect(firstFailed?.payload.error.code).toBe('PERMISSION_DENIED')
    expect(firstFailed?.payload.error.message).toBe(
      'plan mode: only read-only tools are allowed; present the plan with exit-plan-mode',
    )
    expect(firstFailed?.payload.effect).toBe('write')
    expect(ofType(rig.published, 'tool.call.running')).toHaveLength(0)
    expect(recorder.calls).toEqual([])
    expect(rig.chat.requests).toHaveLength(2)
  })
})
