/// <reference types="node" />
import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { EconomyCandidate, Event, Model, Provider } from '@infinia/v2-protocol'
import {
  MemoryLineStore,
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
import { createEconomyCandidateSource } from './economy-candidates.js'
import type { EconomyProviderSource } from './economy-candidates.js'

/**
 * The economy automatic step of the child model chain (specs/economy R4/R6,
 * examples E5–E7, E10, E11) over a REAL `SessionService` with a scripted chat
 * port — the fixture approach of subagent-model.test.ts. The candidate source
 * itself is covered against a fake provider source at the bottom (R5).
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
  /**
   * The fake economy candidate list (R4 step ③). Present → the runner gets an
   * economy dep whose call count the rig records; absent → unwired.
   */
  candidates?: EconomyCandidate[]
  /** The R10 `economyLocalModels` switch behind the fake dep (default false). */
  economyLocalModels?: boolean
}

interface Rig {
  store: MemoryLineStore
  sessions: SessionService
  published: Event[]
  runner: SessionSubagentRunner
  registry: ToolRegistry
  /** How often the fake candidate source was read (E5: zero when off). */
  candidateCalls: number[]
}

function createRig(scripts: ScriptedStream[], options: RigOptions = {}): Rig {
  const clock = new FakeClock(Date.parse('2026-12-27T08:00:00.000Z'))
  const store = new MemoryLineStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock, scripts)
  const published: Event[] = []
  const subscribers = new Set<(event: Event) => void>()
  const registry = new ToolRegistry()
  registry.register(readTool())
  const resolvable = options.resolvable ?? ['m-a', 'm-b', 'm-c']
  const candidateCalls: number[] = []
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
      return () => {
        subscribers.delete(handler)
      }
    },
    logger: noopLogger,
    defaultModelId: () => 'm-a',
    subagentModel: () => options.role?.current ?? null,
    resolveChat: async (modelId) =>
      resolvable.includes(modelId) ? {} : { error: 'UNPROCESSABLE_NO_MODEL', message: `no model '${modelId}': its provider was removed` },
    ...(options.candidates === undefined
      ? {}
      : {
          economy: {
            candidates: async () => {
              candidateCalls.push(1)
              return options.candidates as EconomyCandidate[]
            },
            economyLocalModels: () => options.economyLocalModels ?? false,
          },
        }),
  })
  runnerRef.current = runner
  registry.register(createSubagentTool(runner))
  return { store, sessions, published, runner, registry, candidateCalls }
}

type Outcome = Awaited<ReturnType<SessionSubagentRunner['run']>>

function requireOk(outcome: Outcome): Extract<Outcome, { ok: true }> {
  if (!outcome.ok) throw new Error(`expected an ok result, got ${JSON.stringify(outcome)}`)
  return outcome
}

const ROUND = () => textRound(1000, '答案', { inputTokens: 2, outputTokens: 1 })

async function economyParent(rig: Rig): Promise<string> {
  const parent = await rig.sessions.createSession()
  await rig.sessions.update(parent.id, { model: 'm-main', economy: true })
  return parent.id
}

describe('the automatic step of the child model chain (specs/economy R4, E5)', () => {
  it('E5 ③: economy on and ①② null → the first candidate of the economy order wins', async () => {
    const rig = createRig([ROUND()], {
      candidates: [
        { modelId: 'm-api-a', billingMode: 'api', currency: 'USD', pricing: { input: 0.1, output: 0.2 } },
        { modelId: 'm-cheap', billingMode: 'free' },
      ],
      resolvable: ['m-cheap', 'm-api-a'],
    })
    const parent = await economyParent(rig)
    const before = rig.sessions.list().length

    const child = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent }, new AbortController().signal)).sessionId

    expect(rig.sessions.get(child).model).toBe('m-cheap')
    expect(rig.candidateCalls).toHaveLength(1)
    expect(rig.sessions.list().length).toBe(before + 1)
  })

  it('E5 ②: a resolvable global role wins — the candidate source is never read', async () => {
    const rig = createRig([ROUND()], {
      role: { current: 'm-role' },
      candidates: [{ modelId: 'm-cheap', billingMode: 'free' }],
      resolvable: ['m-role'],
    })
    const parent = await economyParent(rig)

    const child = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent }, new AbortController().signal)).sessionId

    expect(rig.sessions.get(child).model).toBe('m-role')
    expect(rig.candidateCalls).toHaveLength(0)
  })

  it('E5 ①: a resolvable session pin wins — the candidate source is never read', async () => {
    const rig = createRig([ROUND()], {
      candidates: [{ modelId: 'm-cheap', billingMode: 'free' }],
      resolvable: ['m-c'],
    })
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'm-main', economy: true, subagentModel: 'm-c' })

    const child = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal)).sessionId

    expect(rig.sessions.get(child).model).toBe('m-c')
    expect(rig.candidateCalls).toHaveLength(0)
  })

  it('E5 ④: economy off → the parent model, and the economy order is not even computed', async () => {
    const rig = createRig([ROUND()], {
      candidates: [{ modelId: 'm-cheap', billingMode: 'free' }],
      resolvable: ['m-cheap'],
    })
    const parent = await rig.sessions.createSession()
    await rig.sessions.update(parent.id, { model: 'm-main' })

    const child = requireOk(await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent.id }, new AbortController().signal)).sessionId

    expect(rig.sessions.get(child).model).toBe('m-main')
    expect(rig.candidateCalls).toHaveLength(0)
  })
})

describe('skipping unresolvable candidates (specs/economy R6, E6/E7)', () => {
  it('E6: the first candidate fails resolveChat, the second is used and settles ok', async () => {
    const rig = createRig([ROUND()], {
      candidates: [
        { modelId: 'm-free', billingMode: 'free' },
        { modelId: 'm-cheap', billingMode: 'api', currency: 'USD', pricing: { input: 0.1, output: 0.2 } },
      ],
      resolvable: ['m-cheap'],
    })
    const parent = await economyParent(rig)

    const outcome = await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent }, new AbortController().signal)

    expect(outcome.ok).toBe(true)
    expect(rig.sessions.get(requireOk(outcome).sessionId).model).toBe('m-cheap')
    expect(rig.published.filter((event) => event.type === 'turn.failed')).toHaveLength(0)
  })

  it('E7: no candidates → SUBAGENT_FAILED before any child session exists', async () => {
    const rig = createRig([ROUND()], { candidates: [], resolvable: ['m-a'] })
    const parent = await economyParent(rig)
    const before = rig.sessions.list().length

    const outcome = await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent }, new AbortController().signal)

    expect(outcome).toEqual({ ok: false, code: 'SUBAGENT_FAILED', message: 'economy mode found no usable model' })
    expect(rig.sessions.list().length).toBe(before)
    expect(rig.published.filter((event) => event.type === 'turn.started')).toHaveLength(0)
    // No filter residue: an unrelated id gets the list through untouched.
    const all = snapshotToChatTools(rig.registry.snapshot())
    expect(rig.runner.toolsForSession('s_anything', all)).toBe(all)
  })

  it('E7: every candidate unresolvable → the same failed settlement, no child session', async () => {
    const rig = createRig([ROUND()], { candidates: [{ modelId: 'm-cheap', billingMode: 'free' }], resolvable: [] })
    const parent = await economyParent(rig)
    const before = rig.sessions.list().length

    const outcome = await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: parent }, new AbortController().signal)

    expect(outcome).toEqual({ ok: false, code: 'SUBAGENT_FAILED', message: 'economy mode found no usable model' })
    expect(rig.sessions.list().length).toBe(before)
    expect(rig.published.filter((event) => event.type === 'turn.started')).toHaveLength(0)
  })
})

describe('run parents (specs/economy R4, E11)', () => {
  it('E11: a run parent has no session and skips the economy step entirely', async () => {
    const rig = createRig([ROUND()], { candidates: [{ modelId: 'm-cheap', billingMode: 'free' }], resolvable: [] })

    const outcome = await rig.runner.run({ prompt: '查一下', tools: [], maxTurns: 3, parentSessionId: 'r_9' }, new AbortController().signal)

    // S-10 R22 as-is: the child follows the service default (no model pin).
    expect(outcome.ok).toBe(true)
    const child = requireOk(outcome).sessionId
    expect(rig.sessions.get(child).model).toBeNull()
    expect(rig.candidateCalls).toHaveLength(0)
  })
})

// R5 candidate source (specs/economy R5): the fake stands in for
// `ProviderService` behind the structural `EconomyProviderSource` seam and
// pages TWO items per answer to prove the cursor drains.
describe('economy candidate source (specs/economy R5)', () => {
  const API_PRICING = { input: 0.1, output: 0.2 }
  /** A real bundled-catalog id, so the subscription proxy lookup bites. */
  const SUBSCRIPTION_ID = 'qwen-2-5-7b-instruct'

  interface Fixture {
    providers: Provider[]
    models: Model[]
  }

  function fixture(): Fixture {
    const providers: Provider[] = [
      { id: 'p_free', providerType: 'openai-compatible', name: 'free', hasApiKey: true },
      { id: 'p_sub', providerType: 'openai-compatible', name: 'sub', hasApiKey: true, billingMode: 'subscription' },
      {
        id: 'p_api',
        providerType: 'openai-compatible',
        name: 'api',
        hasApiKey: true,
        billingMode: 'api',
        currency: 'USD',
        baseUrl: 'http://127.0.0.1:11434/v1',
      },
    ]
    const models: Model[] = [
      { id: 'm-dup', providerId: 'p_free', label: 'dup', contextWindow: 128_000, maxOutput: 4_096 },
      { id: 'm-free', providerId: 'p_free', label: 'free', contextWindow: 128_000, maxOutput: 4_096 },
      { id: SUBSCRIPTION_ID, providerId: 'p_sub', label: 'sub', contextWindow: 128_000, maxOutput: 4_096 },
      { id: 'm-dup', providerId: 'p_api', label: 'dup', contextWindow: 128_000, maxOutput: 4_096 },
      { id: 'm-api', providerId: 'p_api', label: 'api', contextWindow: 128_000, maxOutput: 4_096, pricing: API_PRICING },
    ]
    return { providers, models }
  }

  /** Two items per page regardless of the asked limit — forces cursor drains. */
  function fakeSource(state: Fixture): EconomyProviderSource {
    const pageOf = <T>(items: readonly T[], keyOf: (item: T) => string, query?: { cursor?: string | undefined }): { items: T[]; nextCursor: string | null } => {
      let start = 0
      if (query?.cursor !== undefined) {
        const index = items.findIndex((item) => keyOf(item) === query.cursor)
        if (index >= 0) start = index + 1
      }
      const page = items.slice(start, start + 2)
      const last = page[page.length - 1]
      return { items: page, nextCursor: start + 2 < items.length && last !== undefined ? keyOf(last) : null }
    }
    return {
      list: async (query) => pageOf(state.providers, (provider) => provider.id, query),
      listAllModels: async (query) => pageOf(state.models, (model) => `${model.providerId}:${model.id}`, query),
    }
  }

  it('builds the candidates from the current providers, first listing wins (R5)', async () => {
    const state = fixture()
    const localModels: { current: boolean } = { current: true }
    const source = createEconomyCandidateSource(fakeSource(state), () => localModels.current)

    const candidates = await source()

    // Free tier first (ids in code-point order), then the subscription proxy,
    // then the priced api model; `m-dup` keeps p_free's `free` mode although
    // p_api lists it too (first listed wins).
    expect(candidates.map((candidate) => candidate.modelId)).toEqual(['m-dup', 'm-free', SUBSCRIPTION_ID, 'm-api'])
    const dup = candidates.find((candidate) => candidate.modelId === 'm-dup')
    expect(dup).toMatchObject({ billingMode: 'free', local: false })
    const sub = candidates.find((candidate) => candidate.modelId === SUBSCRIPTION_ID)
    expect(sub?.billingMode).toBe('subscription')
    expect(sub?.quotaProxy).not.toBeNull()
    expect(sub?.quotaProxy).toBeGreaterThan(0)
    // The loopback provider marks its model local; the api facts ride along.
    expect(candidates.find((candidate) => candidate.modelId === 'm-api')).toEqual({
      modelId: 'm-api',
      billingMode: 'api',
      currency: 'USD',
      pricing: API_PRICING,
      local: true,
    })
  })

  it('an Ollama preset on another machine is local (R10)', async () => {
    const state = fixture()
    state.providers.push({
      id: 'p_ollama',
      providerType: 'openai-compatible',
      name: 'ollama',
      hasApiKey: false,
      presetId: 'ollama',
      baseUrl: 'http://192.168.1.20:11434',
    })
    state.models.push({ id: 'm-ollama', providerId: 'p_ollama', label: 'ollama', contextWindow: 8_192, maxOutput: 2_048 })
    const source = createEconomyCandidateSource(fakeSource(state), () => false)
    const ids = (await source()).map((candidate) => candidate.modelId)
    expect(ids).not.toContain('m-ollama')
    const withLocal = createEconomyCandidateSource(fakeSource(state), () => true)
    const withLocalIds = (await withLocal()).map((candidate) => candidate.modelId)
    expect(withLocalIds).toContain('m-ollama')
    // Local off: neither the preset provider nor the loopback fixture provider's model is listed.
    expect(ids).toEqual(['m-dup', 'm-free', 'qwen-2-5-7b-instruct'])
    // Local on: both free-tier locals join, in model-id order.
    expect(withLocalIds).toEqual(['m-dup', 'm-free', 'm-ollama', 'qwen-2-5-7b-instruct', 'm-api'])
  })

  it('includeLocal:false drops the local model through the order (R10/E10)', async () => {
    const state = fixture()
    const localModels: { current: boolean } = { current: true }
    const source = createEconomyCandidateSource(fakeSource(state), () => localModels.current)

    localModels.current = false
    const candidates = await source()
    expect(candidates.map((candidate) => candidate.modelId)).toEqual(['m-dup', 'm-free', SUBSCRIPTION_ID])
    expect(candidates.some((candidate) => candidate.local === true)).toBe(false)

    // R11: the switch is read per call — flipping it back lets the model in
    // again, and a provider added between calls shows up (current candidates).
    localModels.current = true
    state.providers.push({ id: 'p_late', providerType: 'openai-compatible', name: 'late', hasApiKey: false })
    state.models.push({ id: 'm-late', providerId: 'p_late', label: 'late', contextWindow: 128_000, maxOutput: 4_096 })
    const again = await source()
    expect(again.map((candidate) => candidate.modelId)).toEqual(['m-dup', 'm-free', 'm-late', SUBSCRIPTION_ID, 'm-api'])
  })
})
