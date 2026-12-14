import { describe, expect, it } from 'vitest'

import {
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { SessionMode } from '@infinia/v2-protocol'

import { enterPlanModeInputSchema, createEnterPlanModeTool, createExitPlanModeTool, PLAN_MODE_ERROR_CODES, PLAN_MODE_PROMPT_LINE, exitPlanModeInputSchema } from './index.js'
import type { EnterPlanModeInput, ExitPlanModeInput } from './index.js'
import type { SessionModePortSource } from './port.js'
import type { Tool, ToolContext, ToolResult } from '../types.js'

/**
 * Plan-mode tools (specs/tools/builtin.md enter/exit-plan-mode 〔2026-12-04
 * 补〕; design reference ZCode `tool/16-plan-mode.md`): enter flips the
 * session to `plan` through the injected `SessionModePort`, exit needs a
 * 1–20000 char plan, restores `default` with the fixed result text, is
 * idempotent from default mode, and both surface coded errors when the port
 * is missing or the patch fails.
 */

function fakeCtx(): ToolContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: '/tmp/ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
}

interface FakeMode {
  source: SessionModePortSource
  sets: SessionMode[]
  reads: number
}

function fakeSource(initial: SessionMode = 'default'): FakeMode {
  let mode: SessionMode = initial
  const sets: SessionMode[] = []
  let reads = 0
  const source: SessionModePortSource = {
    portFor: () => ({
      get: () => {
        reads += 1
        return mode
      },
      set: (next) => {
        sets.push(next)
        mode = next
      },
    }),
  }
  return { source, sets, reads }
}

/** A plan-locked port (card C34): what the composition root hands out for a task child that inherited `mode:"plan"`. */
function fakeLockedSource(initial: SessionMode = 'plan'): FakeMode {
  let mode: SessionMode = initial
  const sets: SessionMode[] = []
  let reads = 0
  const source: SessionModePortSource = {
    portFor: () => ({
      get: () => {
        reads += 1
        return mode
      },
      locked: true,
      set: (next) => {
        sets.push(next)
        mode = next
      },
    }),
  }
  return { source, sets, reads }
}

const ENTER = createEnterPlanModeTool
const EXIT = createExitPlanModeTool

async function runOf<I>(tool: Tool<I>, input: I): Promise<ToolResult> {
  return tool.execute(input, fakeCtx())
}

describe('enter-plan-mode (builtin.md)', () => {
  it('flips the session to plan through the port', async () => {
    const fake = fakeSource()
    const tool = ENTER(fake.source)
    const result = await runOf(tool, {} as EnterPlanModeInput)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.output).toEqual({ previousMode: 'default', mode: 'plan', message: 'plan mode active' })
    expect(fake.sets).toEqual(['plan'])
  })

  it('is idempotent when already in plan (no second patch)', async () => {
    const fake = fakeSource('plan')
    const tool = ENTER(fake.source)
    const result = await runOf(tool, {} as EnterPlanModeInput)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.output).toEqual({ previousMode: 'plan', mode: 'plan', message: 'already in plan mode' })
    expect(fake.sets).toEqual([])
  })

  it('reports PLAN_MODE_UNAVAILABLE without a port source', async () => {
    const tool = ENTER(undefined)
    const result = await runOf(tool, {} as EnterPlanModeInput)
    expect(result).toEqual({
      ok: false,
      error: { code: 'PLAN_MODE_UNAVAILABLE', message: expect.stringContaining('session mode port') },
    })
  })

  it('reports PLAN_MODE_SET_FAILED when the session patch fails', async () => {
    const source: SessionModePortSource = {
      portFor: () => ({
        get: () => 'default',
        set: () => {
          throw new Error('session log append failed')
        },
      }),
    }
    const result = await runOf(ENTER(source), {} as EnterPlanModeInput)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe(PLAN_MODE_ERROR_CODES.setFailed)
      expect(result.error.message).toContain('session log append failed')
    }
  })

  it('declares read+workspace and an empty strict input schema', () => {
    const tool = ENTER(fakeSource().source)
    expect(tool.capability).toEqual({ effect: 'read', scope: 'workspace' })
    expect(enterPlanModeInputSchema.safeParse({}).success).toBe(true)
    expect(enterPlanModeInputSchema.safeParse({ why: 'x' }).success).toBe(false)
    expect(tool.concurrentSafe).toBeUndefined()
  })
})

describe('exit-plan-mode (builtin.md)', () => {
  it('restores default with the fixed result text on approval path', async () => {
    const fake = fakeSource('plan')
    const tool = EXIT(fake.source)
    const result = await runOf(tool, { plan: '1. read the spec\n2. write the code' } satisfies ExitPlanModeInput)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output).toEqual({
        plan: '1. read the spec\n2. write the code',
        previousMode: 'plan',
        mode: 'default',
        message: 'plan approved; mode restored to default',
      })
    }
    expect(fake.sets).toEqual(['default'])
  })

  it('is legal from default mode and simply re-sets default (documented decision)', async () => {
    const fake = fakeSource('default')
    const result = await runOf(EXIT(fake.source), { plan: 'x' })
    expect(result.ok).toBe(true)
    expect(fake.sets).toEqual(['default'])
  })

  it('rejects an empty schema and out-of-range plan lengths', () => {
    expect(exitPlanModeInputSchema.safeParse({}).success).toBe(false)
    expect(exitPlanModeInputSchema.safeParse({ plan: '' }).success).toBe(false)
    expect(exitPlanModeInputSchema.safeParse({ plan: 'x'.repeat(20_001) }).success).toBe(false)
    const ok = exitPlanModeInputSchema.safeParse({ plan: 'x'.repeat(20_000) })
    expect(ok.success).toBe(true)
    expect(exitPlanModeInputSchema.safeParse({ plan: 'x', extra: 1 }).success).toBe(false)
  })

  it('reports PLAN_MODE_UNAVAILABLE without a port source', async () => {
    const result = await runOf(EXIT(undefined), { plan: 'x' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe(PLAN_MODE_ERROR_CODES.unavailable)
  })

  it('declares write+outside so the normal policy asks for approval', () => {
    const tool = EXIT(fakeSource().source)
    expect(tool.capability).toEqual({ effect: 'write', scope: 'outside' })
  })

  it('refuses a plan-locked child session with PLAN_MODE_LOCKED, no patch, no approval (specs/subagents R15, card C34)', async () => {
    const fake = fakeLockedSource('plan')
    const result = await runOf(EXIT(fake.source), { plan: '1. x' })
    expect(result).toEqual({
      ok: false,
      error: { code: 'PLAN_MODE_LOCKED', message: 'a child session cannot exit plan mode' },
    })
    // The refusal left the session alone: no mode patch, mode stays plan.
    expect(fake.sets).toEqual([])
  })

  it('exposes the model-facing plan-mode prompt line', () => {
    expect(PLAN_MODE_PROMPT_LINE).toBe(
      'Plan mode is active: research with read-only tools, then call exit-plan-mode with the plan; do not attempt changes.',
    )
  })
})
