import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'

import type { CostAmount, Effect } from '@infinia/v2-protocol'
import type { ToolContext } from '../types.js'
import type { SubagentRunInput, SubagentRunResult, SubagentRunner, SubagentToolInfo } from './runner.js'
import {
  SUBAGENT_ERROR_CODES,
  SUBAGENT_FORBIDDEN_TOOLS,
  SUBAGENT_RESULT_TEXT_LIMIT,
  SUBAGENT_TITLE_PREFIX,
  createSubagentTool,
  subagentDefaultTitle,
  taskInputSchema,
} from './index.js'

/**
 * task tool tests (card C15, specs/subagents/SPEC.md §示例 E1–E10): input
 * validation, the dynamic capability split (read-only vs write-capable
 * delegation), result text composition with the child-session line, the
 * SUBAGENT_* error codes and cancellation against a fake runner port.
 */

/** Catalog fact fixture of E1: dictionary order, one forbidden read tool. */
const CATALOG: readonly SubagentToolInfo[] = [
  { name: 'ask-user', effect: 'read' },
  { name: 'list-dir', effect: 'read' },
  { name: 'read-file', effect: 'read' },
  { name: 'task', effect: 'read' },
  { name: 'write-file', effect: 'write' },
  { name: 'mcp__srv1__probe', effect: 'network' },
]

interface RecordedCall {
  input: SubagentRunInput
  signal: AbortSignal
}

/** Fake port: records `run` calls and settles with the queued results. */
class FakeRunner implements SubagentRunner {
  readonly calls: RecordedCall[] = []
  /** Invoked synchronously inside `run` (tests abort the ctx signal here). */
  onCall: (() => void) | null = null
  /** When true, `run` resolves on the next macrotask instead of immediately. */
  delay = false

  constructor(
    private readonly catalogFacts: readonly SubagentToolInfo[] = CATALOG,
    private readonly results: SubagentRunResult[] = [],
  ) {}

  catalog(): readonly SubagentToolInfo[] {
    return this.catalogFacts
  }

  async run(input: SubagentRunInput, signal: AbortSignal): Promise<SubagentRunResult> {
    this.calls.push({ input, signal })
    this.onCall?.()
    const result = this.results[this.calls.length - 1]
    if (result === undefined) throw new Error('FakeRunner: no queued result for this call')
    if (this.delay) await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    return result
  }
}

function makeContext(signal: AbortSignal = new AbortController().signal): ToolContext {
  return {
    sessionId: 's_parent',
    turnId: 't_9',
    callId: 'c_9',
    workspaceRoot: '/ws',
    grantedPaths: [],
    signal,
    log: new FakeLogger(),
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
}

function okResult(text = 'done', sessionId = 's_c', modelId?: string, cost?: CostAmount | null): SubagentRunResult {
  return {
    ok: true,
    text,
    sessionId,
    usage: { inputTokens: 10, outputTokens: 5 },
    ...(modelId !== undefined ? { modelId } : {}),
    ...(cost === undefined ? {} : { cost }),
  }
}

function errorResult(result: { ok: false; code: string; message: string }): SubagentRunResult {
  return result
}

describe('task (specs/subagents/SPEC.md 示例)', () => {
  it('E1: defaults the tool set to read-only non-forbidden names and maxTurns to 3', async () => {
    const runner = new FakeRunner(CATALOG, [okResult()])
    const tool = createSubagentTool(runner)

    const parsed = taskInputSchema.parse({ prompt: '研究一下' })
    const result = await tool.execute(parsed, makeContext())

    expect(result.ok).toBe(true)
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0]?.input).toEqual({
      prompt: '研究一下',
      tools: ['list-dir', 'read-file'],
      maxTurns: 3,
      parentSessionId: 's_parent',
    })
    expect('title' in (runner.calls[0]?.input ?? {})).toBe(false)
  })

  it('E2: read-only delegation computes read+workspace, static stays read+outside', async () => {
    const runner = new FakeRunner(CATALOG, [okResult()])
    const tool = createSubagentTool(runner)

    const parsed = taskInputSchema.parse({ prompt: 'x', tools: ['read-file'] })
    expect(tool.capabilityOf?.(parsed)).toEqual({ effect: 'read', scope: 'workspace' })
    expect(tool.capability).toEqual({ effect: 'read', scope: 'outside' })
  })

  it('E3: write-capable delegation computes read+outside; unknown names fail closed', () => {
    const runner = new FakeRunner()
    const tool = createSubagentTool(runner)

    const withWrite = taskInputSchema.parse({ prompt: 'x', tools: ['read-file', 'write-file'] })
    expect(tool.capabilityOf?.(withWrite)).toEqual({ effect: 'read', scope: 'outside' })
    const withUnknown = taskInputSchema.parse({ prompt: 'x', tools: ['no-such-tool'] })
    expect(tool.capabilityOf?.(withUnknown)).toEqual({ effect: 'read', scope: 'outside' })
    const empty = taskInputSchema.parse({ prompt: 'x', tools: [] })
    expect(tool.capabilityOf?.(empty)).toEqual({ effect: 'read', scope: 'workspace' })
    const network = taskInputSchema.parse({ prompt: 'x', tools: ['mcp__srv1__probe'] })
    expect(tool.capabilityOf?.(network)).toEqual({ effect: 'read', scope: 'outside' })
  })

  it('E4: unknown or forbidden names fail with SUBAGENT_INVALID_TOOLS and never call the port', async () => {
    for (const tools of [['no-such'], ['ask-user'], ['task'], ['read-file', 'task']]) {
      const runner = new FakeRunner(CATALOG, [okResult()])
      const tool = createSubagentTool(runner)

      const parsed = taskInputSchema.parse({ prompt: 'x', tools })
      const result = await tool.execute(parsed, makeContext())

      expect(result).toEqual({
        ok: false,
        error: {
          code: 'SUBAGENT_INVALID_TOOLS',
          message: expect.stringContaining(tools.find((name) => name !== 'read-file') ?? ''),
        },
      })
      expect(runner.calls).toHaveLength(0)
    }
  })

  it('E4b: an explicit empty tool list is legal (model-only child)', async () => {
    const runner = new FakeRunner(CATALOG, [okResult('plain answer')])
    const tool = createSubagentTool(runner)

    const parsed = taskInputSchema.parse({ prompt: 'x', tools: [] })
    const result = await tool.execute(parsed, makeContext())

    expect(result.ok).toBe(true)
    expect(runner.calls[0]?.input.tools).toEqual([])
  })

  it('E5: success composes the result text with the child session line', async () => {
    const runner = new FakeRunner(CATALOG, [okResult('done', 's_c')])
    const tool = createSubagentTool(runner)

    const parsed = taskInputSchema.parse({ prompt: '…', title: '调研' })
    const result = await tool.execute(parsed, makeContext())

    expect(result.ok).toBe(true)
    const output = (result as { ok: true; output: { text: string; sessionId: string } }).output
    expect(output).toEqual({ text: 'done\nchild session: s_c', sessionId: 's_c' })
    expect(tool.target?.(parsed)).toBe('调研')
    expect(tool.summarize?.(output)).toContain('s_c')
  })

  // R17〔2026-12-26 补〕E21: the child's effective model and cost ride the output.
  it('E21: the output carries the child model and its cost, keeping an explicit null', async () => {
    const cost: CostAmount = { amount: 5, currency: 'CNY' }
    const priced = new FakeRunner(CATALOG, [okResult('done', 's_c', 'm-b', cost)])
    const free = new FakeRunner(CATALOG, [okResult('done', 's_c', 'm-b', null)])
    const bare = new FakeRunner(CATALOG, [okResult('done', 's_c')])

    const parsed = taskInputSchema.parse({ prompt: '…' })
    const pricedOutput = (await createSubagentTool(priced).execute(parsed, makeContext())) as { ok: true; output: Record<string, unknown> }
    const freeOutput = (await createSubagentTool(free).execute(parsed, makeContext())) as { ok: true; output: Record<string, unknown> }
    const bareOutput = (await createSubagentTool(bare).execute(parsed, makeContext())) as { ok: true; output: Record<string, unknown> }

    expect(pricedOutput.output).toEqual({ text: 'done\nchild session: s_c', sessionId: 's_c', model: 'm-b', cost })
    expect(freeOutput.output).toEqual({ text: 'done\nchild session: s_c', sessionId: 's_c', model: 'm-b', cost: null })
    expect(bareOutput.output).toEqual({ text: 'done\nchild session: s_c', sessionId: 's_c' })
  })

  // 〔2026-12-13 · S-10 R22〕the child's spend rides `ctx.reportUsage` when
  // the context carries one (a run's engine binds it to `run.usage` frames);
  // session contexts carry none and the tool stays silent.
  it('reports the child turn usage through ctx.reportUsage on success', async () => {
    const reported: Array<{ inputTokens: number; outputTokens: number; modelId?: string }> = []
    const runner = new FakeRunner(CATALOG, [okResult('done', 's_c', 'm-alpha')])
    const tool = createSubagentTool(runner)
    const context = makeContext()
    context.reportUsage = (usage) => reported.push(usage)

    await tool.execute(taskInputSchema.parse({ prompt: '…' }), context)

    expect(reported).toEqual([{ inputTokens: 10, outputTokens: 5, modelId: 'm-alpha' }])
  })

  it('reports nothing when the context has no reporter or the delegation fails', async () => {
    const reported: unknown[] = []
    const failing = new FakeRunner(CATALOG, [{ ok: false, code: 'SUBAGENT_FAILED', message: 'x' }])
    const context = makeContext()
    context.reportUsage = (usage) => reported.push(usage)

    await createSubagentTool(failing).execute(taskInputSchema.parse({ prompt: '…' }), context)
    await createSubagentTool(new FakeRunner(CATALOG, [okResult()])).execute(
      taskInputSchema.parse({ prompt: '…' }),
      makeContext(), // no reporter
    )

    expect(reported).toEqual([])
  })

  it('E6: port failures pass the code and message through', async () => {
    const runner = new FakeRunner(CATALOG, [
      errorResult({ ok: false, code: 'SUBAGENT_FAILED', message: 'child turn failed: boom' }),
      errorResult({ ok: false, code: 'SUBAGENT_LIMIT', message: 'child hit the maxTurns cap (3)' }),
    ])
    const tool = createSubagentTool(runner)

    const first = await tool.execute(taskInputSchema.parse({ prompt: 'x' }), makeContext())
    expect(first).toEqual({
      ok: false,
      error: { code: 'SUBAGENT_FAILED', message: 'child turn failed: boom' },
    })

    const second = await tool.execute(taskInputSchema.parse({ prompt: 'x' }), makeContext())
    expect(second).toEqual({
      ok: false,
      error: { code: 'SUBAGENT_LIMIT', message: 'child hit the maxTurns cap (3)' },
    })
  })

  it('E7: oversized child text truncates at the limit and keeps the session line', async () => {
    const long = 'a'.repeat(SUBAGENT_RESULT_TEXT_LIMIT + 5000)
    const runner = new FakeRunner(CATALOG, [okResult(long, 's_long')])
    const tool = createSubagentTool(runner)

    const result = await tool.execute(taskInputSchema.parse({ prompt: 'x' }), makeContext())

    expect(result.ok).toBe(true)
    const output = (result as { ok: true; output: { text: string } }).output
    const lines = output.text.split('\n')
    expect(lines[lines.length - 1]).toBe('child session: s_long')
    expect(lines[0]).toBe(`${'a'.repeat(SUBAGENT_RESULT_TEXT_LIMIT)}… [truncated]`)
  })

  it('E8: aborting the context signal yields SUBAGENT_CANCELLED and aborts the port signal', async () => {
    const controller = new AbortController()
    const runner = new FakeRunner(CATALOG, [okResult()])
    runner.delay = true
    runner.onCall = () => controller.abort()
    const tool = createSubagentTool(runner)

    const result = await tool.execute(taskInputSchema.parse({ prompt: 'x' }), makeContext(controller.signal))

    expect(result).toEqual({
      ok: false,
      error: { code: 'SUBAGENT_CANCELLED', message: expect.any(String) },
    })
    expect(runner.calls[0]?.signal.aborted).toBe(true)
  })

  it('E8b: a port result that already settled wins over a later abort', async () => {
    const controller = new AbortController()
    const runner = new FakeRunner(CATALOG, [okResult('fast', 's_fast')])
    runner.onCall = () => { queueMicrotask(() => controller.abort()) }
    const tool = createSubagentTool(runner)

    const result = await tool.execute(taskInputSchema.parse({ prompt: 'x' }), makeContext(controller.signal))

    expect(result.ok).toBe(true)
    expect((result as { ok: true; output: { text: string } }).output.text).toContain('fast')
  })

  it('E9: the schema rejects empty/oversized prompts and out-of-range maxTurns', () => {
    expect(taskInputSchema.safeParse({ prompt: '' }).success).toBe(false)
    expect(taskInputSchema.safeParse({ prompt: 'x'.repeat(20_001) }).success).toBe(false)
    expect(taskInputSchema.safeParse({ prompt: 'x', maxTurns: 0 }).success).toBe(false)
    expect(taskInputSchema.safeParse({ prompt: 'x', maxTurns: 11 }).success).toBe(false)
    expect(taskInputSchema.safeParse({ prompt: 'x', maxTurns: 1.5 }).success).toBe(false)
    expect(taskInputSchema.safeParse({ prompt: 'x', extra: 1 }).success).toBe(false)
    expect(taskInputSchema.safeParse({ prompt: 'x', maxTurns: 10 }).success).toBe(true)
  })

  it('E10: the target defaults to the trimmed first line capped at 40 code points', () => {
    expect(subagentDefaultTitle('第一行\n第二行')).toBe('第一行')
    expect(subagentDefaultTitle('   padded  text   ')).toBe('padded  text')
    const long = Array.from({ length: 60 }, (_, i) => String(i % 10)).join('')
    expect(Array.from(subagentDefaultTitle(long))).toHaveLength(40)
    expect(SUBAGENT_TITLE_PREFIX).toBe('[task] ')
    expect([...SUBAGENT_FORBIDDEN_TOOLS]).toEqual(['task', 'ask-user'])
    expect(SUBAGENT_ERROR_CODES.invalidTools).toBe('SUBAGENT_INVALID_TOOLS')
    expect(SUBAGENT_ERROR_CODES.cancelled).toBe('SUBAGENT_CANCELLED')
    expect(SUBAGENT_ERROR_CODES.failed).toBe('SUBAGENT_FAILED')
    expect(SUBAGENT_ERROR_CODES.limit).toBe('SUBAGENT_LIMIT')
  })

  it('E2b: every catalog effect value stays a protocol Effect (type-level guard)', () => {
    const effects: Effect[] = CATALOG.map((info) => info.effect)
    expect(effects.length).toBe(CATALOG.length)
  })
})
