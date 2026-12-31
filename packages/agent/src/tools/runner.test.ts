import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { Event, Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import type { ApprovalPolicy, Sandbox, UserRule } from '../permission/index.js'
import {
  makeAbortingTool,
  makeBigOutputTool,
  makeCrashingTool,
  makeHangingTool,
  makeImageTool,
  makeReadFileTool,
  makeRecorder,
  makeRunCommandTool,
  makeWriteFileTool,
} from './testing.js'
import type { ToolRecorder } from './testing.js'
import { CANCEL_GRACE_MS, runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'
import type { Tool, ToolResult } from './types.js'

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

// --- harness -------------------------------------------------------------------

interface HarnessOptions {
  sandbox?: Sandbox
  policy?: ApprovalPolicy
  rules?: UserRule[]
  register?: (registry: ToolRegistry) => void
}

interface Harness {
  clock: FakeClock
  fakeBroker: FakePermissionBroker
  registry: ToolRegistry
  seqs: number[]
  controller: AbortController
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  const registry = new ToolRegistry()
  options.register?.(registry)
  let next = 1
  const seqs: number[] = []
  const controller = new AbortController()
  const log: Logger = new FakeLogger()
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => {
      seqs.push(next)
      return next++
    },
    sandbox: options.sandbox ?? 'workspace-write',
    policy: options.policy ?? 'on-request',
    rules: options.rules ?? [],
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: controller.signal,
    log,
  }
  return {
    clock,
    fakeBroker,
    registry,
    seqs,
    controller,
    run: (request) => runToolCall(request, base, deps),
  }
}

function payloadOf(event: Event | undefined): Record<string, unknown> {
  return (event?.payload ?? {}) as Record<string, unknown>
}

// --- tests ---------------------------------------------------------------------

describe('runToolCall', () => {
  // Spec S-02 E3: allow goes straight through (positive).
  it('E3: allow executes directly and emits created/running/completed in order', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })

    expect(recorder.calls).toEqual(['src/a.ts'])
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
    const created = payloadOf(outcome.events[0])
    expect(created.target).toBe('src/a.ts')
    expect(created.effect).toBe('read')
    expect(created.input).toEqual({ path: 'src/a.ts' })
    const completed = payloadOf(outcome.events[2])
    expect(completed.summary).toBe('read src/a.ts (120 lines)')
    expect(completed.durationMs).toBe(0)
    // R10 backfill consistency: the returned result and tool_result carry the
    // same trimmed output the completed event carries.
    expect(outcome.result).toEqual({ ok: true, output: completed.output })
    expect(outcome.toolResult.isError).toBe(false)
    // seq strictly increasing, ts ISO-8601.
    expect(h.seqs).toEqual([1, 2, 3])
    for (const event of outcome.events) expect(event.ts).toMatch(/^\d{4}-\d{2}-\d{2}T.+Z$/)
    expect(outcome.events.every((event) => event.sessionId === SESSION && event.turnId === TURN)).toBe(true)
  })

  // Spec S-02 E4: ask path waits for the broker, then runs.
  it('E4: ask waits for the broker allow-once; durationMs excludes the approval wait', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeRunCommandTool(recorder)) })
    const pending = h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"yarn test"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.clock.advance(5000) // approval wait — must not count into durationMs
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'allow-once')
    const outcome = await pending

    expect(recorder.calls).toEqual(['yarn test'])
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.running',
      'tool.call.completed',
    ])
    expect(payloadOf(outcome.events[4]).durationMs).toBe(0)
    expect(payloadOf(outcome.events[4]).output).toEqual({
      command: 'yarn test',
      stdout: 'ok',
      stderr: '',
      exitCode: 0,
      truncated: false,
    })
    expect(payloadOf(outcome.events[2]).decision).toBe('allow-once')
    expect(outcome.rule).toBeUndefined()
  })

  it('E4: allow-always surfaces the rule object for the caller to persist', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeRunCommandTool(recorder)) })
    h.fakeBroker.enqueueAutoResolution({ decision: 'allow-always', by: 'user' })
    const outcome = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"yarn test"}' })
    expect(recorder.calls).toEqual(['yarn test'])
    expect(outcome.rule).toEqual({ tool: 'run-command', match: 'yarn test', decision: 'allow' })
  })

  // Spec S-02 E5: synchronous deny produces PERMISSION_DENIED without executing.
  it('E5: sync deny emits created+failed(PERMISSION_DENIED) and never executes', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({
      sandbox: 'read-only',
      register: (r) => r.register(makeWriteFileTool(recorder)),
    })
    const outcome = await h.run({
      callId: 'c1',
      tool: 'write-file',
      argumentsText: '{"path":"src/a.ts","content":"hi"}',
    })

    expect(recorder.calls).toEqual([])
    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.failed'])
    const failed = payloadOf(outcome.events[1])
    expect(failed.error).toEqual({ code: 'PERMISSION_DENIED', message: expect.any(String) })
    expect(failed.durationMs).toBe(0)
    expect(outcome.events.some((event) => event.type === 'approval.requested')).toBe(false)
    expect(outcome.result).toEqual({
      ok: false,
      error: { code: 'PERMISSION_DENIED', message: expect.any(String) },
    })
  })

  // Spec S-02 E6: broker deny also ends in PERMISSION_DENIED without executing.
  it('E6: broker deny produces approval.resolved(deny) then failed(PERMISSION_DENIED)', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeRunCommandTool(recorder)) })
    const pending = h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"yarn test"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'deny')
    const outcome = await pending

    expect(recorder.calls).toEqual([])
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.failed',
    ])
    expect(payloadOf(outcome.events[2])).toMatchObject({ decision: 'deny', by: 'user' })
    expect(payloadOf(outcome.events[3]).error).toEqual({ code: 'PERMISSION_DENIED', message: expect.any(String) })
  })

  // Spec S-02 E7: schema-invalid input emits a single failed(INVALID_INPUT) mentioning the field.
  it('E7: schema-invalid input emits only failed(INVALID_INPUT) whose message names the field', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path": 42}' })

    expect(recorder.calls).toEqual([])
    expect(outcome.events).toHaveLength(1)
    expect(outcome.events[0]?.type).toBe('tool.call.failed')
    expect(payloadOf(outcome.events[0]).error).toEqual({ code: 'INVALID_INPUT', message: expect.stringContaining('path') })
  })

  it('E7: unparsable argument JSON is INVALID_INPUT as well', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path": 42' })
    expect(outcome.events).toHaveLength(1)
    expect(payloadOf(outcome.events[0]).error).toMatchObject({ code: 'INVALID_INPUT' })
  })

  // Spec S-02 E8/R7: unknown tool name → single failed(TOOL_NOT_FOUND).
  it('E8: unknown tool emits only failed(TOOL_NOT_FOUND)', async () => {
    const h = makeHarness()
    const outcome = await h.run({ callId: 'c1', tool: 'deploy-prod', argumentsText: '{}' })
    expect(outcome.events).toHaveLength(1)
    expect(outcome.events[0]?.type).toBe('tool.call.failed')
    expect(payloadOf(outcome.events[0]).error).toEqual({ code: 'TOOL_NOT_FOUND', message: expect.any(String) })
  })

  // Spec S-02 E9 + S-05 R12/R10: >32 KiB output is middle-trimmed; tool_result matches.
  it('E9: oversized stdout is middle-trimmed and the backfill matches the event output', async () => {
    // full-access: execute+workspace passes the table outright (the trim is the point here).
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(makeBigOutputTool()) })
    const outcome = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"big"}' })

    const completed = payloadOf(outcome.events[2])
    const output = completed.output as { stdout: string; truncated: boolean }
    expect(output.stdout).toBe(
      `${'a'.repeat(16_384)}\n[truncated: 15424 bytes omitted]\n${'a'.repeat(8_192)}`,
    )
    expect(output.truncated).toBe(true)
    expect(outcome.result).toEqual({ ok: true, output })
    expect(outcome.toolResult.content).toEqual([{ type: 'text', text: JSON.stringify(output) }])
    // R9: summary over 120 chars is cut to 117 + ellipsis.
    expect(completed.summary).toBe(`ran ${'a'.repeat(113)}...`)
    expect((completed.summary as string).length).toBe(120)
  })

  // Spec S-02 E10/R11: cancellation reaches the executing tool and ends CANCELLED.
  it('E10: cancelling mid-execution aborts the tool and emits failed(CANCELLED)', async () => {
    const recorder: ReturnType<typeof makeRecorder> & { sawAbort: boolean } = { calls: [], sawAbort: false }
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(makeAbortingTool(recorder)) })
    const pending = h.run({ callId: 'c1', tool: 'slow-tool', argumentsText: '{"path":"a"}' })
    await vi.waitFor(() => expect(recorder.calls).toHaveLength(1))
    h.controller.abort()
    const outcome = await pending

    expect(recorder.sawAbort).toBe(true)
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.failed',
    ])
    expect(payloadOf(outcome.events[2]).error).toEqual({ code: 'CANCELLED', message: expect.any(String) })
  })

  it('R11: a hung tool is finished as CANCELLED once the grace period lapses', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(makeHangingTool(recorder)) })
    const pending = h.run({ callId: 'c1', tool: 'hanging-tool', argumentsText: '{"path":"a"}' })
    await vi.waitFor(() => expect(recorder.calls).toHaveLength(1))
    h.controller.abort() // starts the runner's grace timer
    h.clock.advance(CANCEL_GRACE_MS) // the tool never returns; the runner closes out
    const outcome = await pending
    expect(payloadOf(outcome.events[2]).error).toMatchObject({ code: 'CANCELLED' })
  })

  // Spec S-02 E12: uncaught exception maps to TOOL_CRASHED with the class name.
  it('E12: uncaught TypeError becomes failed(TOOL_CRASHED) naming the class', async () => {
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(makeCrashingTool()) })
    const outcome = await h.run({ callId: 'c1', tool: 'crashing-tool', argumentsText: '{"path":"a"}' })
    const failed = payloadOf(outcome.events[2])
    expect(failed.error).toEqual({ code: 'TOOL_CRASHED', message: expect.stringContaining('TypeError') })
    expect(outcome.result).toEqual({ ok: false, error: { code: 'TOOL_CRASHED', message: expect.any(String) } })
  })

  // Spec S-02 E11 (shape check via stand-in): tool-reported error passes through verbatim.
  it('tool-reported ok:false errors pass through with durationMs', async () => {
    const failing: Tool<{ path: string }> = {
      name: 'read-file',
      description: 'Read a text file.',
      inputSchema: z.object({ path: z.string() }),
      capability: { effect: 'read', scope: 'workspace' },
      async execute() {
        return { ok: false, error: { code: 'FILE_NOT_FOUND', message: 'no such file: missing.txt' } }
      },
    }
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(failing) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"missing.txt"}' })
    const failed = payloadOf(outcome.events[2])
    expect(failed.error).toEqual({ code: 'FILE_NOT_FOUND', message: 'no such file: missing.txt' })
    expect(failed.durationMs).toBe(0)
    expect(outcome.toolResult.isError).toBe(true)
  })

  // Spec S-05 R13 via the runner: image output stays verbatim in the event and
  // the backfill carries an image content block.
  it('S-05 R13: image output is kept verbatim and extracted into an image part', async () => {
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(makeImageTool()) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"logo.png"}' })
    expect(payloadOf(outcome.events[2]).output).toEqual({
      kind: 'image',
      path: 'logo.png',
      mediaType: 'image/png',
      contentBase64: 'QUJD',
    })
    expect(outcome.toolResult.content).toEqual([{ type: 'image', mediaType: 'image/png', data: 'QUJD' }])
  })

  // specs/tools 输出约定〔2026-12-10〕/ S-07 R23/E18: a tool's `meta` is copied
  // verbatim onto the completed frame and NEVER reaches the model backfill.
  it('S-07 R23: a tool meta rides the completed frame but not the tool_result', async () => {
    const h = makeHarness({
      sandbox: 'full-access',
      register: (r) => r.register(makeMetaTool({ ui: { resourceUri: 'ui://x/wizard' } })),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'meta-tool', argumentsText: '{}' })
    const completed = payloadOf(outcome.events[2])
    expect(completed.meta).toEqual({ ui: { resourceUri: 'ui://x/wizard' } })
    expect(completed.output).toEqual({ done: true })
    // R10 backfill consistency is about `output` only; the meta never reaches it.
    expect(JSON.stringify(outcome.toolResult)).not.toContain('ui://x/wizard')
    expect(outcome.toolResult.content).toEqual([{ type: 'text', text: JSON.stringify({ done: true }) }])
  })

  it('S-07 R23: meta serialized over 16 KiB is dropped entirely (never trimmed)', async () => {
    const h = makeHarness({
      sandbox: 'full-access',
      register: (r) => r.register(makeMetaTool({ pad: 'x'.repeat(17_000) })),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'meta-tool', argumentsText: '{}' })
    expect('meta' in payloadOf(outcome.events[2])).toBe(false)
  })

  it('S-07 R23: meta serialized exactly at 16 KiB stays verbatim', async () => {
    // `{"pad":"…"}"` — 8 + N + 2 characters, so N = 16374 serializes to 16384.
    const h = makeHarness({
      sandbox: 'full-access',
      register: (r) => r.register(makeMetaTool({ pad: 'x'.repeat(16_374) })),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'meta-tool', argumentsText: '{}' })
    expect(payloadOf(outcome.events[2]).meta).toEqual({ pad: 'x'.repeat(16_374) })
  })

  it('S-07 R23: a failed result carries no meta', async () => {
    const h = makeHarness({ sandbox: 'full-access', register: (r) => r.register(makeFailingMetaTool()) })
    const outcome = await h.run({ callId: 'c1', tool: 'meta-tool', argumentsText: '{}' })
    const failed = payloadOf(outcome.events[2])
    expect(failed.error).toMatchObject({ code: 'FILE_NOT_FOUND' })
    expect('meta' in failed).toBe(false)
  })

  // Spec S-26 R4: a tool's `approvalLine` rides the approval request's
  // `command`; the decision key (and therefore an allow-always rule's `match`)
  // stays the target, and the created frame keeps the target too.
  it('S-26 R4: approvalLine is the approval command while the rule match stays the target', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeApprovalLineTool(recorder)) })
    h.fakeBroker.enqueueAutoResolution({ decision: 'allow-always', by: 'user' })
    const outcome = await h.run({ callId: 'c1', tool: 'line-tool', argumentsText: '{"app":"Notes"}' })

    expect(h.fakeBroker.requests[0]?.command).toBe('act on Notes')
    expect(outcome.rule).toEqual({ tool: 'line-tool', match: 'Notes', decision: 'allow' })
    expect(payloadOf(outcome.events[0]).target).toBe('Notes')
    expect(recorder.calls).toEqual(['Notes'])
  })

  // specs/workflow R29〔2026-12-29 补 · 安全审查〕: the session's sandbox level
  // rides the ToolContext, so sandbox-bound tools (the `workflow` tool) can
  // start runs that never exceed the session.
  it('R29: the tool context carries the session sandbox level', async () => {
    const levels: unknown[] = []
    const probe: Tool = {
      name: 'ctx-probe',
      description: 'Records the sandbox level of its context.',
      inputSchema: z.object({}),
      capability: { effect: 'read', scope: 'workspace' },
      async execute(_input, ctx) {
        levels.push(ctx.sandboxLevel)
        return { ok: true, output: null }
      },
    }
    const h = makeHarness({ sandbox: 'read-only', register: (r) => r.register(probe) })
    await h.run({ callId: 'c1', tool: 'ctx-probe', argumentsText: '{}' })
    expect(levels).toEqual(['read-only'])
  })
})

/** A minimal read tool whose ok result carries the given `meta` (S-07 R23). */
function makeMetaTool(meta: Record<string, unknown> | undefined): Tool<{}> {
  return {
    name: 'meta-tool',
    description: 'Returns a meta payload.',
    inputSchema: z.object({}),
    capability: { effect: 'read', scope: 'workspace' },
    async execute() {
      return meta === undefined ? { ok: true, output: { done: true } } : { ok: true, output: { done: true }, meta }
    },
  }
}

/** execute+system stand-in declaring an approval line (S-26 R4). */
function makeApprovalLineTool(recorder: ToolRecorder): Tool<{ app: string }> {
  return {
    name: 'line-tool',
    description: 'Acts on another app; approval shows a friendly line.',
    inputSchema: z.object({ app: z.string() }),
    capability: { effect: 'execute', scope: 'system' },
    async execute(input: { app: string }): Promise<ToolResult> {
      recorder.calls.push(input.app)
      return { ok: true, output: { app: input.app } }
    },
    target: (input) => input.app,
    approvalLine: (input) => `act on ${input.app}`,
  }
}

/** A minimal read tool that fails after "carrying" a meta (never published). */
function makeFailingMetaTool(): Tool<{}> {
  return {
    name: 'meta-tool',
    description: 'Fails with a meta-shaped payload around.',
    inputSchema: z.object({}),
    capability: { effect: 'read', scope: 'workspace' },
    async execute() {
      return { ok: false, error: { code: 'FILE_NOT_FOUND', message: 'missing' } }
    },
  }
}
