/// <reference types="node" />
import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { Event, PriceFact, PriceOf } from '@infinia/v2-protocol'
import {
  MemoryLineStore,
  SUBAGENT_TITLE_PREFIX,
  ScriptedChatPort,
  SessionLogService,
  SessionService,
  ToolRegistry,
  createSubagentTool,
  noopLogger,
  snapshotToChatTools,
} from '@infinia/v2-agent'
import type { ScriptedStream } from '@infinia/v2-agent'
import { describe, expect, it } from 'vitest'

import { z } from 'zod'

import { createSessionSubagentRunner } from './subagent.js'
import type { SessionSubagentRunner } from './subagent.js'

/**
 * The child model chain and the result cost (〔2026-12-26 补〕specs/subagents
 * R16/R17, examples E19–E21) over a REAL `SessionService` with a scripted
 * chat port. Its own rig (the C15 rig in subagent.test.ts predates the
 * R16/R17 host deps); the file split keeps both under the 500-line rule.
 */

/** One scripted round: text deltas, usage, clean stop. */
function textRound(at: number, text: string, usage: { inputTokens: number; outputTokens: number }): ScriptedStream {
  return {
    startAt: at,
    steps: [
      { at, event: { type: 'text.delta', delta: text } },
      { at: at + 10, event: { type: 'usage', usage } },
      { at: at + 20, event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

function readTool(): ToolLike {
  return {
    name: 'read-file',
    description: 'test read tool',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: async () => ({ ok: true, output: { content: 'read' } }),
  }
}

interface ToolLike {
  name: string
  description: string
  inputSchema: z.ZodType
  capability: { effect: 'read'; scope: 'workspace' }
  execute: () => Promise<{ ok: true; output: { content: string } }>
}

interface RigOptions {
  /** The global `ext.models.subagentModelId` role, read live. */
  role?: { current: string | null }
  /** Model ids `resolveChat` answers for; everything else is an error. */
  resolvable?: string[]
  /** The current price lookup behind the result cost. */
  priceOf?: PriceOf
}

interface Rig {
  store: MemoryLineStore
  sessions: SessionService
  published: Event[]
  runner: SessionSubagentRunner
  registry: ToolRegistry
}

function createRig(scripts: ScriptedStream[], options: RigOptions = {}): Rig {
  const clock = new FakeClock(Date.parse('2026-12-26T08:00:00.000Z'))
  const store = new MemoryLineStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock, scripts)
  const published: Event[] = []
  const subscribers = new Set<(event: Event) => void>()
  const registry = new ToolRegistry()
  registry.register(readTool())
  const resolvable = options.resolvable ?? ['m-a', 'm-b', 'm-c']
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
    defaultModelId: () => 'm-a',
    catalog: [
      { id: 'm-a', contextWindow: 128_000, maxOutput: 4_096 },
      { id: 'm-b', contextWindow: 128_000, maxOutput: 4_096 },
      { id: 'm-c', contextWindow: 128_000, maxOutput: 4_096 },
    ],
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
    defaultModelId: () => 'm-a',
    subagentModel: () => options.role?.current ?? null,
    resolveChat: async (modelId) =>
      resolvable.includes(modelId) ? {} : { error: 'UNPROCESSABLE_NO_MODEL', message: `no model '${modelId}': its provider was removed` },
    ...(options.priceOf === undefined ? {} : { pricing: { priceOf: async () => options.priceOf as PriceOf } }),
  })
  runnerRef.current = runner
  registry.register(createSubagentTool(runner))
  return { store, sessions, published, runner, registry }
}

type Outcome = Awaited<ReturnType<SessionSubagentRunner['run']>>

function requireOk(outcome: Outcome): Extract<Outcome, { ok: true }> {
  if (!outcome.ok) throw new Error(`expected an ok result, got ${JSON.stringify(outcome)}`)
  return outcome
}

const CHILD_USAGE = { inputTokens: 1_500_000, outputTokens: 250_000 }

describe('child model chain (specs/subagents R16, E19/E20)', () => {
  it('E19: the session setting wins over the global role, which wins over the parent model', async () => {
    const round = () => textRound(1000, '答案', { inputTokens: 2, outputTokens: 1 })
    const rig = createRig([round(), round()], {
      role: { current: 'm-b' },
    })
    const s1 = await rig.sessions.createSession()
    const s2 = await rig.sessions.createSession()
    await rig.sessions.update(s2.id, { subagentModel: 'm-c' })
    const before = rig.sessions.list().length

    const run = (sessionId: string) => rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: sessionId }, new AbortController().signal)
    const child1 = requireOk(await run(s1.id)).sessionId
    const child2 = requireOk(await run(s2.id)).sessionId

    expect(rig.sessions.get(child1).model).toBe('m-b')
    expect(rig.sessions.get(child2).model).toBe('m-c')
    // The parents' own models are untouched (both follow the default here).
    expect(rig.sessions.get(s1.id).model).toBeNull()
    expect(rig.sessions.get(s2.id).model).toBeNull()
    expect(rig.sessions.list().length).toBe(before + 2)
  })

  it('E19 ③: with no setting anywhere the child keeps the parent model', async () => {
    const rig = createRig([textRound(1000, '答案', { inputTokens: 2, outputTokens: 1 })])
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'm-a', sandbox: 'workspace-write' })

    const child = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal)).sessionId

    expect(rig.sessions.get(child).model).toBe('m-a')
    expect(rig.sessions.get(child).sandbox).toBe('workspace-write')
    expect(rig.sessions.get(child).approvalPolicy).toBe('never')
  })

  it('E19: a run parent skips the session leg and keeps its origin marker', async () => {
    const rig = createRig([textRound(1000, '答案', { inputTokens: 2, outputTokens: 1 })], { role: { current: 'm-b' } })

    const child = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: 'r_9' }, new AbortController().signal)).sessionId

    expect(rig.sessions.get(child).model).toBe('m-b')
    const originPatches = (await rig.store.read(child))
      .filter((frame) => frame.type === 'session.updated')
      .map((frame) => (frame.payload as { patch?: { origin?: string } }).patch)
    expect(originPatches).toContainEqual({ origin: 'run' })
  })

  it('E20: a role model that cannot be resolved fails the delegation before any child exists', async () => {
    const rig = createRig([textRound(1000, '答案', { inputTokens: 2, outputTokens: 1 })], { role: { current: null }, resolvable: ['m-a'] })
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'm-a', subagentModel: 'm-gone' })
    const before = rig.sessions.list().length

    const outcome = await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal)

    expect(outcome).toMatchObject({ ok: false, code: 'SUBAGENT_FAILED' })
    expect(outcome.ok ? '' : outcome.message).toContain('subagent model m-gone could not be resolved')
    expect(rig.sessions.list().length).toBe(before)
    expect(rig.published.filter((event) => event.type === 'turn.started')).toHaveLength(0)
    // No filter was left behind: an unrelated id gets the list through untouched.
    const all = snapshotToChatTools(rig.registry.snapshot())
    expect(rig.runner.toolsForSession('s_anything', all)).toBe(all)
  })

  it('E20 ③: the parent-model leg is not pre-checked — an unresolvable parent model is the R13 start failure', async () => {
    const rig = createRig([textRound(1000, '答案', { inputTokens: 2, outputTokens: 1 })], { role: { current: null }, resolvable: [] })
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'm-a' })

    const outcome = await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal)

    // The scripted port answers any model here, so the turn simply runs and
    // completes: the pre-check of ①② never fired for the ③ leg.
    expect(outcome.ok).toBe(true)
  })
})

describe('result model and cost (specs/subagents R17, E21)', () => {
  const PRICED: PriceOf = (modelId) => (modelId === 'm-b' ? { kind: 'priced', pricing: { input: 2, output: 8 }, currency: 'CNY' } : { kind: 'zero' })
  const SUBSCRIPTION: PriceOf = () => ({ kind: 'zero' })
  const UNPRICED: PriceOf = (): PriceFact => ({ kind: 'unpriced' })

  async function runChild(priceOf: PriceOf, childModel: string | null): Promise<Outcome> {
    const rig = createRig([textRound(1000, '答案', CHILD_USAGE)], { role: { current: childModel }, priceOf })
    const parent = await rig.sessions.createSession()
    return rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal)
  }

  it('E21: names the child model and prices the child turn', async () => {
    const ok = requireOk(await runChild(PRICED, 'm-b'))
    expect(ok.modelId).toBe('m-b')
    expect(ok.cost).toEqual({ amount: 5, currency: 'CNY' })
  })

  it('E21: zero-cost and unpriced models report a null cost but still name the model', async () => {
    expect(requireOk(await runChild(SUBSCRIPTION, 'm-b')).cost).toBeNull()
    expect(requireOk(await runChild(UNPRICED, 'm-b')).cost).toBeNull()
    expect(requireOk(await runChild(UNPRICED, 'm-b')).modelId).toBe('m-b')
  })

  it('E21: a child that follows names the service default and prices by it', async () => {
    const rig = createRig([textRound(1000, '答案', CHILD_USAGE)], {
      priceOf: (modelId) => (modelId === 'm-a' ? { kind: 'priced', pricing: { input: 1, output: 2 }, currency: 'USD' } : { kind: 'zero' }),
    })
    const parent = await rig.sessions.createSession()
    const ok = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal))
    expect(rig.sessions.get(ok.sessionId).model).toBeNull()
    expect(ok.modelId).toBe('m-a')
    expect(ok.cost).toEqual({ amount: 2, currency: 'USD' })
  })

  it('R17: without a price source the result names the model and carries no cost field', async () => {
    const rig = createRig([textRound(1000, '答案', CHILD_USAGE)], { role: { current: 'm-b' } })
    const parent = await rig.sessions.createSession()
    const ok = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal))
    expect(ok.modelId).toBe('m-b')
    expect(ok).not.toHaveProperty('cost')
  })
})
