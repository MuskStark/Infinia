import { describe, expect, it } from 'vitest'

import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakePermissionBroker, FakeStorePort } from '@infinia/v2-protocol'
import type { ArtifactPort, ArtifactSaveInput, ArtifactSaveResult, Event } from '@infinia/v2-protocol'

import { z } from 'zod'

import { PermissionBrokerService } from '../permission/index.js'
import { createRunCommandTool } from './system/run-command/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import type { Tool, ToolResult } from './types.js'
import { ToolRegistry } from './registry.js'

/**
 * Runner-level artifact persistence (specs/tools/SPEC.md R22〔2026-12-04 补〕,
 * card 大结果落盘; E24–E26): over-budget model-facing text is persisted
 * through the optional `ArtifactPort` and replaced by the `<persisted-output>`
 * placeholder in the completed output and the backfilled tool_result; port
 * failures fall back to today's trim, under-budget and port-less runs are
 * untouched. The helpers themselves are unit-tested in
 * `internal/artifact.test.ts`.
 */

const ROOT = '/tmp/ws'

/** Recording fake port; `fail` makes `save` reject (write-layer failure). */
class FakeArtifactPort implements ArtifactPort {
  readonly calls: ArtifactSaveInput[] = []
  fail = false

  async save(input: ArtifactSaveInput): Promise<ArtifactSaveResult> {
    if (this.fail) throw new Error('ARTIFACT_WRITE_FAILED: disk full')
    this.calls.push(input)
    return {
      id: `artifacts/${input.sessionId}/${input.toolCallId}-${input.name}`,
      path: `artifacts/${input.sessionId}/${input.toolCallId}-${input.name}`,
      sizeBytes: typeof input.bytes === 'string' ? input.bytes.length : 0,
    }
  }
}

/** Read-effect tool whose output text is `size` 'a' characters, short summary. */
function makeBigTool(size: number): Tool<{ path: string }> {
  return {
    name: 'big-tool',
    description: 'Returns a big text output.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input: { path: string }): Promise<ToolResult> {
      return { ok: true, output: { path: input.path, text: 'a'.repeat(size) } }
    },
    target: (input) => input.path,
    summarize: (output) => `big ${(output as { path: string }).path}`,
  }
}

interface Harness {
  artifacts: FakeArtifactPort
  exec: FakeExecPort
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
}

function makeHarness(options: { artifacts?: ArtifactPort; bigToolSize?: number } = {}): Harness {
  const clock = new FakeClock()
  const exec = new FakeExecPort()
  const artifacts = new FakeArtifactPort()
  const registry = new ToolRegistry()
  registry.register(makeBigTool(options.bigToolSize ?? 40_000))
  registry.register(createRunCommandTool())
  // Auto-approve any negotiated approval: these tests focus on output
  // persistence, not on the broker (run-command's execute effect asks under
  // workspace-write).
  const fakeBroker = new FakePermissionBroker(clock)
  fakeBroker.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
  let next = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => next++,
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules: [],
    ports: { fs: new FakeFsPort(), exec, http: new FakeHttpPort(), store: new FakeStorePort() },
    ...(options.artifacts === undefined ? {} : { artifacts }),
  }
  const base: ToolRunBase = {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return { artifacts, exec, run: (request) => runToolCall(request, base, deps) }
}

function completedPayload(outcome: ToolRunOutcome): { output?: unknown; summary?: string } {
  const completed = outcome.events.find((event: Event) => event.type === 'tool.call.completed')
  return (completed?.payload ?? {}) as { output?: unknown; summary?: string }
}

describe('runToolCall artifact persistence (R22)', () => {
  it('E24: replaces over-budget text with the placeholder, saving the full text once', async () => {
    const h = makeHarness({ artifacts: new FakeArtifactPort() })
    const outcome = await h.run({ callId: 'c1', tool: 'big-tool', argumentsText: '{"path":"a.ts"}' })

    expect(outcome.result.ok).toBe(true)
    // save: exactly once, with the FULL untrimmed model-facing text.
    expect(h.artifacts.calls).toHaveLength(1)
    expect(h.artifacts.calls[0]).toMatchObject({ sessionId: 's_1', turnId: 't_1', toolCallId: 'c1', name: 'big-tool' })
    expect(h.artifacts.calls[0]?.bytes).toBe(JSON.stringify({ path: 'a.ts', text: 'a'.repeat(40_000) }))

    // The completed output and the backfilled tool_result hold the placeholder.
    const { output, summary } = completedPayload(outcome)
    expect(typeof output).toBe('string')
    expect((output as string).startsWith('<persisted-output>')).toBe(true)
    expect(outcome.toolResult.content).toEqual([
      { type: 'text', text: expect.stringContaining('<persisted-output>') },
    ])
    expect(summary?.endsWith(' (full output saved)')).toBe(true)
    expect(summary).toContain('big a.ts')
  })

  it("E25: keeps today's trim when the port throws, tool still completes", async () => {
    const h = makeHarness({ artifacts: new FakeArtifactPort() })
    h.artifacts.fail = true
    const outcome = await h.run({ callId: 'c1', tool: 'big-tool', argumentsText: '{"path":"a.ts"}' })

    expect(outcome.result.ok).toBe(true)
    const { output, summary } = completedPayload(outcome)
    expect((output as { text?: string }).text).toContain('[truncated:')
    expect(JSON.stringify(output)).not.toContain('<persisted-output>')
    expect(summary?.endsWith(' (full output saved)')).toBe(false)
  })

  it("E25: keeps today's trim when no port is wired", async () => {
    const h = makeHarness()
    const outcome = await h.run({ callId: 'c1', tool: 'big-tool', argumentsText: '{"path":"a.ts"}' })
    const { output } = completedPayload(outcome)
    expect((output as { text?: string }).text).toContain('[truncated:')
    expect(h.artifacts.calls).toHaveLength(0)
  })

  it('E26: under-budget output is untouched and save is not called', async () => {
    const h = makeHarness({ artifacts: new FakeArtifactPort(), bigToolSize: 1_000 })
    const outcome = await h.run({ callId: 'c1', tool: 'big-tool', argumentsText: '{"path":"a.ts"}' })

    expect(outcome.result.ok).toBe(true)
    expect(h.artifacts.calls).toHaveLength(0)
    const { output, summary } = completedPayload(outcome)
    expect((output as { text?: string }).text).toBe('a'.repeat(1_000))
    expect(summary).toBe('big a.ts')
  })

  it('run-command budget is 30_000: a 40k stdout becomes the placeholder', async () => {
    const h = makeHarness({ artifacts: new FakeArtifactPort() })
    h.exec.setFallback({ stdout: 'b'.repeat(40_000), stderr: '', exitCode: 0, timedOut: false, truncated: true })
    const outcome = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"make all"}' })

    expect(outcome.result.ok).toBe(true)
    expect(h.artifacts.calls).toHaveLength(1)
    expect(h.artifacts.calls[0]?.name).toBe('run-command')
    // The full text is what tools/result.ts would have fed the model.
    expect(h.artifacts.calls[0]?.bytes).toBe(
      JSON.stringify({ command: 'make all', stdout: 'b'.repeat(40_000), stderr: '', exitCode: 0, truncated: true }),
    )
    const { output, summary } = completedPayload(outcome)
    expect(typeof output).toBe('string')
    expect(output as string).toContain('<persisted-output>')
    expect(summary?.endsWith(' (full output saved)')).toBe(true)
  })

  it('a normal small call with a port wired behaves exactly as before', async () => {
    const h = makeHarness({ artifacts: new FakeArtifactPort() })
    h.exec.setFallback({ stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    const outcome = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"echo ok"}' })
    expect(outcome.result.ok).toBe(true)
    const { output, summary } = completedPayload(outcome)
    expect((output as { stdout?: string }).stdout).toBe('ok')
    expect(summary).toBe('ran echo ok (exit 0)')
    expect(h.artifacts.calls).toHaveLength(0)
  })
})
