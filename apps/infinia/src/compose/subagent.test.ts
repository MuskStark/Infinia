/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSqliteStore } from '@infinia/v2-adapters'
import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { ChatEvent, ChatPort, ChatRequest, Event } from '@infinia/v2-protocol'
import {
  MemoryLineStore,
  SUBAGENT_TITLE_PREFIX,
  ScriptedChatPort,
  SessionLogService,
  SessionService,
  SkillService,
  ToolRegistry,
  createExitPlanModeTool,
  createSubagentTool,
  noopLogger,
  snapshotToChatTools,
} from '@infinia/v2-agent'
import type { ScriptedStream, Tool } from '@infinia/v2-agent'
import { InMemoryEventBus } from '@infinia/v2-server'
import { afterAll, describe, expect, it } from 'vitest'

import { z } from 'zod'

import { createSessionSubagentRunner } from './subagent.js'
import type { SessionSubagentRunner } from './subagent.js'
import { wireAgentServices } from './services.js'

/**
 * Host subagent runner tests (card C15, specs/subagents/SPEC.md §示例 E11–E16):
 * the port implemented over a REAL `SessionService` with a scripted chat port —
 * child session creation and inheritance, the never-ask approval collapse,
 * per-session tool filtering, cancellation propagation and the maxTurns cap.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-subagent-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Minimal read-effect tool so the child can run a real, allowed call. */
function inlineReadTool(): Tool<{ path: string }> {
  return {
    name: 'read-file',
    description: 'test read tool',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: async (input) => ({ ok: true, output: { content: `read ${input.path}` } }),
  }
}

/** Execute-effect tool: verdict ask under workspace-write, denied by never. */
function inlineCommandTool(recorder: string[]): Tool<{ command: string }> {
  return {
    name: 'run-command',
    description: 'test command tool',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    execute: async (input) => {
      recorder.push(input.command)
      return { ok: true, output: { exitCode: 0 } }
    },
  }
}

interface RoundUsage {
  inputTokens: number
  outputTokens: number
}

/** One scripted round: a real tool call with arguments, usage, tool_calls finish. */
function toolRound(at: number, callId: string, name: string, args: string, usage: RoundUsage): ScriptedStream {
  return {
    startAt: at,
    steps: [
      { at, event: { type: 'tool_call.begin', callId, name } },
      { at: at + 10, event: { type: 'tool_call.delta', callId, argumentsDelta: args } },
      { at: at + 20, event: { type: 'tool_call.end', callId } },
      { at: at + 30, event: { type: 'usage', usage } },
      { at: at + 40, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

/** One scripted round: text deltas, usage, clean stop. */
function textRound(at: number, text: string, usage: RoundUsage): ScriptedStream {
  return {
    startAt: at,
    steps: [
      { at, event: { type: 'text.delta', delta: text } },
      { at: at + 10, event: { type: 'usage', usage } },
      { at: at + 20, event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

interface RigOptions {
  commandLog?: string[]
  /** Settings default model; `null` simulates "no model configured". */
  defaultModel?: string | null
}

interface Rig {
  store: MemoryLineStore
  sessions: SessionService
  chat: ScriptedChatPort
  published: Event[]
  runner: SessionSubagentRunner
  registry: ToolRegistry
}

function createRig(scripts: ScriptedStream[], options: RigOptions = {}): Rig {
  const clock = new FakeClock(Date.parse('2026-12-04T08:00:00.000Z'))
  const store = new MemoryLineStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock, scripts)
  const published: Event[] = []
  const subscribers = new Set<(event: Event) => void>()
  const registry = new ToolRegistry()
  registry.register(inlineReadTool())
  if (options.commandLog !== undefined) registry.register(inlineCommandTool(options.commandLog))
  // Mutable holder: the tools resolver runs per request, after construction.
  const runnerRef: { current: SessionSubagentRunner | null } = { current: null }
  const sessions = new SessionService({
    logs,
    store,
    chat,
    clock,
    publish: (event) => {
      published.push(event)
      for (const handler of subscribers) handler(event)
    },
    defaultModelId: () => options.defaultModel === undefined ? 'test-model' : options.defaultModel,
    catalog: [{ id: 'test-model', contextWindow: 128_000, maxOutput: 4_096 }],
    registry,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    tools: (sessionId) => {
      const all = snapshotToChatTools(registry.snapshot())
      return runnerRef.current?.toolsForSession(sessionId, all) ?? all
    },
  })
  const runner = createSessionSubagentRunner({
    sessions,
    store,
    registry,
    subscribe: (handler) => {
      subscribers.add(handler)
      return () => { subscribers.delete(handler) }
    },
    logger: noopLogger,
  })
  runnerRef.current = runner
  registry.register(createSubagentTool(runner))
  return { store, sessions, chat, published, runner, registry }
}

function frameOf<K extends Event['type']>(frames: Event[], type: K): Extract<Event, { type: K }> | undefined {
  return frames.find((frame): frame is Extract<Event, { type: K }> => frame.type === type)
}

/** The single child session of the test rig (found by its `[task] ` title). */
function childOf(rig: Rig): string {
  const child = rig.sessions.list().find((entry) => entry.title.startsWith(SUBAGENT_TITLE_PREFIX))
  if (child === undefined) throw new Error(`no child session with the ${SUBAGENT_TITLE_PREFIX} title exists`)
  return child.id
}

type SubagentOutcome = Awaited<ReturnType<SessionSubagentRunner['run']>>

function requireOk(outcome: SubagentOutcome): Extract<SubagentOutcome, { ok: true }> {
  if (!outcome.ok) throw new Error(`expected an ok result, got ${JSON.stringify(outcome)}`)
  return outcome
}

describe('session subagent runner (specs/subagents/SPEC.md 示例 E11–E16)', () => {
  it('E11/E17/E13: creates an inheriting child session, filters its tools and returns the final text', async () => {
    const rig = createRig([
      toolRound(1000, 'c_1', 'read-file', '{"path":"a.ts"}', { inputTokens: 7, outputTokens: 3 }),
      textRound(2000, '答案', { inputTokens: 2, outputTokens: 1 }),
    ])
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'test-model', sandbox: 'workspace-write' })

    const outcome = await rig.runner.run(
      { prompt: '查一下', tools: ['read-file'], maxTurns: 3, parentSessionId: parent.id, title: '调研' },
      new AbortController().signal,
    )
    const ok = requireOk(outcome)

    // E17: the port returns the raw child text; the tool composes the
    // `child session:` line (specs/subagents R5/R6, tool test E5).
    expect(ok.text).toBe('答案')
    expect(ok.usage).toEqual({ inputTokens: 9, outputTokens: 4 })

    // E11: ordinary session with the [task] title and inherited settings.
    const child = ok.sessionId
    const state = rig.sessions.get(child)
    expect(state.title).toBe(`${SUBAGENT_TITLE_PREFIX}调研`)
    expect(state.approvalPolicy).toBe('never')
    expect(state.model).toBe('test-model')
    expect(state.sandbox).toBe('workspace-write')
    expect(rig.sessions.list().some((entry) => entry.id === child)).toBe(true)
    const started = frameOf(await rig.store.read(child), 'turn.started')
    expect(started?.payload.input?.text).toBe('查一下')

    // E13: the child's machine is offered exactly the requested tools.
    expect(rig.chat.requests[0]?.tools?.map((tool) => tool.name)).toEqual(['read-file'])
    const all = snapshotToChatTools(rig.registry.snapshot())
    expect(rig.runner.toolsForSession(child, all).map((tool) => tool.name)).toEqual(['read-file'])
    expect(rig.runner.toolsForSession('s_unrelated', all).map((tool) => tool.name)).toEqual(all.map((tool) => tool.name))
    expect(rig.runner.catalog().map((info) => `${info.name}:${info.effect}`)).toContain('read-file:read')
  })

  it('E12: a child tool call needing approval is denied, not prompted', async () => {
    const commandLog: string[] = []
    const rig = createRig(
      [
        toolRound(1000, 'c_1', 'run-command', '{"command":"rm -rf /"}', { inputTokens: 5, outputTokens: 2 }),
        textRound(2000, 'done anyway', { inputTokens: 1, outputTokens: 1 }),
      ],
      { commandLog },
    )
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'test-model', sandbox: 'workspace-write' })

    const outcome = await rig.runner.run(
      { prompt: '危险委托', tools: ['run-command'], maxTurns: 3, parentSessionId: parent.id },
      new AbortController().signal,
    )
    const ok = requireOk(outcome)

    // The turn completes; the denied call produced no execution and no prompt.
    const frames = await rig.store.read(ok.sessionId)
    const denied = frames.find((frame) => frame.type === 'tool.call.failed')
    expect(denied !== undefined && denied.payload.error.code).toBe('PERMISSION_DENIED')
    expect(rig.published.some((event) => event.type === 'approval.requested')).toBe(false)
    expect(commandLog).toEqual([])
  })

  it('E14: aborting the port signal cancels the child turn and reports SUBAGENT_CANCELLED', async () => {
    const rig = createRig([{ startAt: 1000, steps: [{ holdUntilAbort: true }] }])
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'test-model' })
    const controller = new AbortController()

    const pending = rig.runner.run(
      { prompt: '慢任务', tools: ['read-file'], maxTurns: 3, parentSessionId: parent.id },
      controller.signal,
    )
    controller.abort()
    const outcome = await pending

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.code).toBe('SUBAGENT_CANCELLED')
    expect(outcome.message).toContain('child session')
    const frames = await rig.store.read(childOf(rig))
    expect(frames.some((frame) => frame.type === 'turn.cancelled')).toBe(true)
  })

  it('E15: exceeding maxTurns cancels the child and reports SUBAGENT_LIMIT', async () => {
    const rig = createRig([
      toolRound(1000, 'c_1', 'read-file', '{"path":"a.ts"}', { inputTokens: 1, outputTokens: 1 }),
      toolRound(2000, 'c_2', 'read-file', '{"path":"b.ts"}', { inputTokens: 1, outputTokens: 1 }),
    ])
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'test-model' })

    const outcome = await rig.runner.run(
      { prompt: '跑不完', tools: ['read-file'], maxTurns: 1, parentSessionId: parent.id },
      new AbortController().signal,
    )

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.code).toBe('SUBAGENT_LIMIT')
    const frames = await rig.store.read(childOf(rig))
    expect(frames.some((frame) => frame.type === 'turn.cancelled')).toBe(true)
  })

  it('E13b: a startTurn failure cleans up and reports SUBAGENT_FAILED', async () => {
    // No default model and no parent model → the child turn precheck throws.
    const rig = createRig([], { defaultModel: null })
    const parent = await rig.sessions.createSession()

    const outcome = await rig.runner.run(
      { prompt: '无模型', tools: ['read-file'], maxTurns: 3, parentSessionId: parent.id },
      new AbortController().signal,
    )

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.code).toBe('SUBAGENT_FAILED')
    expect(rig.sessions.list().some((entry) => entry.title.startsWith(SUBAGENT_TITLE_PREFIX))).toBe(false)
  })

  // 〔2026-12-13 · S-10 R22〕a run-caused child is marked `origin:"run"` in
  // its log before its turn starts, so the usage fold attributes its spend to
  // the run's `run.usage` frames instead of double counting; a session-side
  // child stays unmarked (its own log remains the spend's record). The ok
  // result rides the billed model when the parent pinned one.
  it('marks a run-parented child origin:"run" and reports the billed model; session children stay unmarked', async () => {
    const rig = createRig([
      textRound(1000, '答案', { inputTokens: 6, outputTokens: 2 }),
      textRound(2000, '再答', { inputTokens: 3, outputTokens: 1 }),
    ])
    const sessionParent = await rig.sessions.createSession()
    await rig.sessions.update(sessionParent.id, { model: 'test-model' })

    const fromSession = requireOk(
      await rig.runner.run(
        { prompt: '查一下', tools: [], maxTurns: 2, parentSessionId: sessionParent.id },
        new AbortController().signal,
      ),
    )
    const fromRun = requireOk(
      await rig.runner.run(
        { prompt: '再查', tools: [], maxTurns: 2, parentSessionId: 'r_900' },
        new AbortController().signal,
      ),
    )

    expect(fromSession.modelId).toBe('test-model')
    expect(fromRun.modelId).toBeUndefined() // the run parent pins no model

    const markerOf = async (childId: string): Promise<unknown> => {
      const frames = await rig.store.read(childId)
      const marker = frames.find((frame) => frame.type === 'session.updated' && frame.turnId === null)
      return marker !== undefined ? (marker.payload as { patch: Record<string, unknown> }).patch['origin'] : undefined
    }
    const sessionFrames = await rig.store.read(fromSession.sessionId)
    expect(
      sessionFrames.some((frame) => frame.type === 'session.updated' && (frame.payload as { patch: Record<string, unknown> }).patch['origin'] !== undefined),
    ).toBe(false)
    // The marker precedes the child's first turn frame (fold ordering).
    expect(await markerOf(fromRun.sessionId)).toBe('run')
    const runFrames = await rig.store.read(fromRun.sessionId)
    expect(runFrames.findIndex((frame) => frame.type === 'turn.started')).toBeGreaterThan(
      runFrames.findIndex((frame) => frame.type === 'session.updated' && (frame.payload as { patch: Record<string, unknown> }).patch['origin'] === 'run'),
    )
  })

  it('E18: a plan-mode parent creates a plan-locked child; default parents are unchanged (specs/subagents R15, card C34)', async () => {
    // The registry gets the exit tool over the same port wiring services.ts
    // uses: live mode reads, `locked` from the runner's plan-lock table.
    const rig = createRig([
      toolRound(1000, 'c_1', 'exit-plan-mode', '{"plan":"1. 只读研究"}', { inputTokens: 4, outputTokens: 2 }),
      textRound(2000, '计划已呈交', { inputTokens: 1, outputTokens: 1 }),
    ])
    rig.registry.register(
      createExitPlanModeTool({
        portFor: (sessionId) => ({
          get: () => rig.sessions.get(sessionId).mode ?? 'default',
          locked: rig.runner.isPlanLocked(sessionId),
          set: async (mode) => {
            await rig.sessions.update(sessionId, { mode })
          },
        }),
      }),
    )
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'test-model', sandbox: 'full-access', mode: 'plan' })

    const outcome = await rig.runner.run(
      { prompt: '替我做计划', tools: ['exit-plan-mode'], maxTurns: 3, parentSessionId: parent.id },
      new AbortController().signal,
    )
    const ok = requireOk(outcome)

    // R15: the child was created IN plan mode and stays there.
    const child = ok.sessionId
    expect(rig.sessions.get(child).mode).toBe('plan')
    // exit-plan-mode inside the child is a tool error, not an approval.
    const frames = await rig.store.read(child)
    const failed = frames.find((frame) => frame.type === 'tool.call.failed')
    expect(failed !== undefined && failed.payload.error).toEqual({
      code: 'PLAN_MODE_LOCKED',
      message: 'a child session cannot exit plan mode',
    })
    // The creation patch is the only session.updated — the refusal patched nothing.
    const patches = frames.filter((frame) => frame.type === 'session.updated')
    expect(patches).toHaveLength(1)
    expect(patches[0]?.payload.patch).toMatchObject({ mode: 'plan' })
    expect(rig.published.some((event) => event.type === 'approval.requested')).toBe(false)
    expect(rig.sessions.get(child).mode).toBe('plan')
  })

  it('E18 反例组: a default-mode parent leaves the child mode unset (R15 unchanged path)', async () => {
    const rig = createRig([textRound(1000, 'done', { inputTokens: 1, outputTokens: 1 })])
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'test-model' })

    const outcome = await rig.runner.run(
      { prompt: '普通委托', tools: ['read-file'], maxTurns: 3, parentSessionId: parent.id },
      new AbortController().signal,
    )
    const ok = requireOk(outcome)

    expect(rig.sessions.get(ok.sessionId).mode).toBeNull()
    expect(rig.runner.isPlanLocked(ok.sessionId)).toBe(false)
  })

  it('E16: wireAgentServices registers the task tool into the shared registry', async () => {
    const store = createSqliteStore(':memory:')
    try {
      const requests: ChatRequest[] = []
      const chat: ChatPort = {
        stream(request, _signal) {
          requests.push(request)
          return (async function* () {
            yield { type: 'text.delta', delta: 'ok' }
            yield { type: 'finish', reason: 'stop' as const }
          })()
        },
      }
      const registry = new ToolRegistry()
      registry.register(inlineReadTool())
      const skills = new SkillService({
        fs: new FakeFsPort(),
        logger: new FakeLogger(),
        dataDir: root,
        builtinRoot: null,
        workspaceRoot: root,
      })
      const wired = wireAgentServices({
        store,
        chat,
        bus: new InMemoryEventBus(),
        workspaceRoot: root,
        execEnv: {},
        registry,
        skills,
        logger: noopLogger,
        defaultModelId: () => 'test-model',
      })
      const task = registry.get('task')
      expect(task?.name).toBe('task')
      expect(task?.capability).toEqual({ effect: 'read', scope: 'outside' })

      // The registered tool reaches the next model request of a normal session.
      const state = await wired.sessions.createSession()
      const turn = await wired.sessions.startTurn(state.id, { text: '你好' })
      const outcome = await turn.done
      expect(outcome.status).toBe('completed')
      expect(requests[0]?.tools?.map((tool) => tool.name)).toContain('task')
    } finally {
      store.close()
    }
  })
})
