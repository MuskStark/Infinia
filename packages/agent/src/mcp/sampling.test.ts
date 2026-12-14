import { describe, expect, it } from 'vitest'

import {
  FakeChatPort,
  FakeClock,
  FakeLogger,
  FakePermissionBroker,
} from '@infinia/v2-protocol'
import type { ChatEvent } from '@infinia/v2-protocol'

import { DEFAULT_APPROVAL_TIMEOUT_MS, PermissionBrokerService } from '../permission/broker.js'
import type { NegotiateContext } from '../permission/broker.js'
import type { ChatResolution } from '../providers/index.js'

import {
  DEFAULT_SAMPLING_BUDGET_PER_HOUR,
  DEFAULT_SAMPLING_MAX_TOKENS,
  McpSamplingService,
  SAMPLING_RPC_ERROR_CODE,
  SAMPLING_WINDOW_MS,
} from './sampling.js'
import type { McpCallbackContext } from './sampling.js'

/**
 * MCP `sampling/createMessage` handling (S-07 R13–R15, card R2.5): the R14
 * per-server hourly budget, the R15 approval negotiation through the existing
 * `PermissionBrokerService` (narrowed options, fail-closed denials) and the
 * R13 normalization onto `ChatPort` with the maxTokens clamp. Frames are
 * returned to the caller, never published here.
 */

const EPOCH = Date.parse('2026-12-03T08:00:00.000Z')

function seqFrom(start: number): () => number {
  let current = start - 1
  return () => {
    current += 1
    return current
  }
}

function negotiationCtx(overrides?: Partial<NegotiateContext>): NegotiateContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    // Non-null on purpose: sampling options must be narrowed by `kind`, not by
    // the workspace rule that would offer `allow-always` to tools (R15).
    workspaceRoot: '/tmp/ws',
    nextSeq: seqFrom(1),
    ...overrides,
  }
}

function callbackCtx(overrides?: Partial<McpCallbackContext>): McpCallbackContext {
  return {
    serverId: 'm1',
    serverName: 'echo',
    sessionModel: null,
    sandbox: 'workspace-write',
    negotiation: negotiationCtx(),
    ...overrides,
  }
}

const BASE_PARAMS: Record<string, unknown> = {
  messages: [{ role: 'user', content: { type: 'text', text: '总结' } }],
  maxTokens: 100,
}

/** Text-only stream script ending in a normal finish. */
const TEXT_SCRIPT: ChatEvent[] = [
  { type: 'text.delta', delta: 'hel' },
  { type: 'text.delta', delta: 'lo' },
  { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } },
  { type: 'finish', reason: 'stop' },
]

interface World {
  clock: FakeClock
  brokerFake: FakePermissionBroker
  brokerService: PermissionBrokerService
  chat: FakeChatPort
  seenModels: Array<string | null | undefined>
  sampling: McpSamplingService
}

function makeWorld(): World {
  const clock = new FakeClock(EPOCH)
  const brokerFake = new FakePermissionBroker(clock)
  const logger = new FakeLogger()
  const brokerService = new PermissionBrokerService({ clock, broker: brokerFake, logger })
  const chat = new FakeChatPort()
  const seenModels: Array<string | null | undefined> = []
  const sampling = new McpSamplingService({
    broker: brokerService,
    resolveChat: async (sessionModel) => {
      seenModels.push(sessionModel)
      const resolution: ChatResolution = {
        port: chat,
        modelId: 'test-model',
        providerId: 'p_1',
        contextWindow: 32768,
        maxOutput: 4096,
        reasoning: false,
        compat: [],
      }
      return resolution
    },
    clock,
    logger,
  })
  return { clock, brokerFake, brokerService, chat, seenModels, sampling }
}

/** One approved + executed sampling round trip (caller pre-enqueues scripts). */
async function runOnce(world: World, params: Record<string, unknown>): Promise<void> {
  world.brokerFake.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
  world.chat.enqueue(TEXT_SCRIPT)
  const outcome = await world.sampling.handle(params, callbackCtx())
  if (!outcome.ok) throw new Error(`expected a successful sampling: ${outcome.error.message}`)
}

describe('McpSamplingService', () => {
  it('rejects with `sampling budget exhausted`, no approval and one warning notification (E10/R14)', async () => {
    const world = makeWorld()
    for (let i = 0; i < DEFAULT_SAMPLING_BUDGET_PER_HOUR; i += 1) {
      await runOnce(world, BASE_PARAMS)
    }
    expect(world.chat.requests.length).toBe(DEFAULT_SAMPLING_BUDGET_PER_HOUR)

    const outcome = await world.sampling.handle(BASE_PARAMS, callbackCtx())
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('expected the budget rejection')
    expect(outcome.error.code).toBe(SAMPLING_RPC_ERROR_CODE)
    expect(outcome.error.message).toBe('sampling budget exhausted')
    // No approval was offered for the exhausted request (R14).
    expect(world.brokerFake.requests.length).toBe(DEFAULT_SAMPLING_BUDGET_PER_HOUR)
    expect(outcome.events.length).toBe(1)
    const frame = outcome.events[0]
    if (frame === undefined || frame.type !== 'notification.created') {
      throw new Error('expected a notification.created frame')
    }
    expect(frame.sessionId).toBe('')
    expect(frame.turnId).toBeNull()
    expect(frame.payload.level).toBe('warning')
    // The chat port was not called a 21st time.
    expect(world.chat.requests.length).toBe(DEFAULT_SAMPLING_BUDGET_PER_HOUR)
  })

  it('keeps the budget per server and frees it when the window rolls over (R14)', async () => {
    const world = makeWorld()
    for (let i = 0; i < DEFAULT_SAMPLING_BUDGET_PER_HOUR; i += 1) {
      await runOnce(world, BASE_PARAMS)
    }
    // A different server still has its own budget (E10 is scoped to `m1`).
    world.brokerFake.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
    world.chat.enqueue(TEXT_SCRIPT)
    const other = await world.sampling.handle(BASE_PARAMS, callbackCtx({ serverId: 'm2', serverName: 'other' }))
    expect(other.ok).toBe(true)

    // Rolling window: after a full hour the budget is available again.
    world.clock.advance(SAMPLING_WINDOW_MS + 1)
    world.brokerFake.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
    world.chat.enqueue(TEXT_SCRIPT)
    const recovered = await world.sampling.handle(BASE_PARAMS, callbackCtx())
    expect(recovered.ok).toBe(true)
  })

  it('denies unapproved sampling before any model call and narrows the options (E9/R15)', async () => {
    const world = makeWorld()
    world.brokerFake.enqueueAutoResolution({ decision: 'deny', by: 'user' })

    const outcome = await world.sampling.handle(BASE_PARAMS, callbackCtx())
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('expected the denial')
    expect(outcome.error.code).toBe(SAMPLING_RPC_ERROR_CODE)
    expect(outcome.error.message).toContain('sampling denied')
    expect(world.chat.requests.length).toBe(0)

    const [requested, resolved] = outcome.events
    if (requested === undefined || requested.type !== 'approval.requested') {
      throw new Error('expected the approval.requested frame first')
    }
    expect(requested.payload.kind).toBe('sampling')
    expect(requested.payload.options).toEqual(['allow-once', 'deny'])
    expect(requested.payload.title).toContain('echo')
    expect(requested.payload.title).toContain('test-model')
    if (resolved === undefined || resolved.type !== 'approval.resolved') {
      throw new Error('expected the approval.resolved frame last')
    }
    expect(resolved.payload.decision).toBe('deny')
    expect(resolved.payload.by).toBe('user')
  })

  it('passes the sampling kind through the broker negotiation payload (R15/R17)', async () => {
    const world = makeWorld()
    world.brokerFake.enqueueAutoResolution({ decision: 'deny', by: 'user' })
    await world.sampling.handle(BASE_PARAMS, callbackCtx())
    const request = world.brokerFake.requests[0]
    expect((request as (typeof request & { kind?: string }) | undefined)?.kind).toBe('sampling')
  })

  it('prefers the context broker — the owning session — over the constructor one (card MCP 收尾)', async () => {
    // The composition root negotiates against the session that issued the
    // in-flight tools/call, so `ctx.broker` (the session's broker service)
    // must win over whatever the service was constructed with.
    const world = makeWorld()
    const clock = new FakeClock(EPOCH)
    const sessionFake = new FakePermissionBroker(clock)
    const sessionBroker = new PermissionBrokerService({ clock, broker: sessionFake })
    sessionFake.enqueueAutoResolution({ decision: 'deny', by: 'user' })
    const outcome = await world.sampling.handle(BASE_PARAMS, callbackCtx({ broker: sessionBroker }))
    expect(outcome.ok).toBe(false)
    expect(sessionFake.requests).toHaveLength(1)
    expect(world.brokerFake.requests).toHaveLength(0)
  })

  it('fails closed without a broker connection (R15, S-03 R18)', async () => {
    const clock = new FakeClock(EPOCH)
    const chat = new FakeChatPort()
    const sampling = new McpSamplingService({
      // A broker service without a connection: every negotiation denies.
      broker: new PermissionBrokerService({ clock }),
      resolveChat: async () => ({
        port: chat,
        modelId: 'test-model',
        providerId: 'p_1',
        contextWindow: 32768,
        maxOutput: 4096,
        reasoning: false,
        compat: [],
      }),
      clock,
    })
    const outcome = await sampling.handle(BASE_PARAMS, callbackCtx())
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('expected the fail-closed denial')
    expect(outcome.error.message).toContain('sampling denied')
    expect(chat.requests.length).toBe(0)
  })

  it('denies on broker timeout (R15) and on turn cancellation (R17)', async () => {
    const world = makeWorld()
    const controller = new AbortController()
    const pending = world.sampling.handle(
      BASE_PARAMS,
      callbackCtx({ negotiation: negotiationCtx({ signal: controller.signal }) }),
    )
    // Let the negotiation register its abort listener (resolveChat awaits a
    // microtask first), then cancel the turn.
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    const cancelled = await pending
    expect(cancelled.ok).toBe(false)
    if (!cancelled.ok) expect(cancelled.error.message).toContain('sampling denied')
    expect(world.chat.requests.length).toBe(0)

    const timed = world.sampling.handle(BASE_PARAMS, callbackCtx())
    // Same tick first: the deadline timer only exists once the negotiation
    // reached the injected broker port.
    await new Promise((resolve) => setTimeout(resolve, 0))
    world.clock.advance(DEFAULT_APPROVAL_TIMEOUT_MS + 1)
    const timedOut = await timed
    expect(timedOut.ok).toBe(false)
    if (!timedOut.ok) expect(timedOut.error.message).toContain('sampling denied')
  })

  it('calls ChatPort once after approval with the clamped maxTokens (E8/R13)', async () => {
    const world = makeWorld()
    const params: Record<string, unknown> = {
      ...BASE_PARAMS,
      maxTokens: 999_999,
      systemPrompt: 'Be brief.',
      temperature: 0.5,
      modelPreferences: { hints: [{ name: 'claude-sonnet-4-5' }], intelligencePriority: 1 },
      includeContext: 'allServers',
      stopSequences: ['END'],
    }
    world.brokerFake.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
    world.chat.enqueue(TEXT_SCRIPT)

    const outcome = await world.sampling.handle(params, callbackCtx({ sessionModel: 'test-model' }))
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error(`expected success: ${outcome.error.message}`)

    expect(world.chat.requests.length).toBe(1)
    const request = world.chat.requests[0]
    if (request === undefined) throw new Error('expected the captured ChatRequest')
    // The clamp (R13): the MCP-side 999_999 reaches the port as 1024.
    expect(request.maxOutputTokens).toBe(DEFAULT_SAMPLING_MAX_TOKENS)
    expect(request.temperature).toBe(0.5)
    expect(request.messages.length).toBe(2)
    expect(request.messages[0]?.role).toBe('system')
    expect(request.messages[0]?.content).toEqual([{ type: 'text', text: 'Be brief.' }])
    expect(request.messages[1]?.role).toBe('user')
    // The session model the caller resolved (injected resolveChat saw it).
    expect(world.seenModels[0]).toBe('test-model')

    expect(outcome.result).toEqual({
      role: 'assistant',
      content: { type: 'text', text: 'hello' },
      model: 'test-model',
      stopReason: 'endTurn',
    })
    const resolved = outcome.events.at(-1)
    if (resolved === undefined || resolved.type !== 'approval.resolved') {
      throw new Error('expected the approval.resolved frame last')
    }
    expect(resolved.payload.decision).toBe('allow-once')
  })

  it('rejects image and audio content before approval without any frame (R13)', async () => {
    const world = makeWorld()
    const imageParams: Record<string, unknown> = {
      messages: [
        {
          role: 'user',
          content: { type: 'image', mediaType: 'image/png', data: 'aGVsbG8=' },
        },
        { role: 'assistant', content: { type: 'audio', data: 'aGVsbG8=', mimeType: 'audio/wav' } },
      ],
      maxTokens: 100,
    }
    const outcome = await world.sampling.handle(imageParams, callbackCtx())
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('expected the content rejection')
    expect(outcome.error.code).toBe(SAMPLING_RPC_ERROR_CODE)
    expect(outcome.error.message).toContain('not supported')
    expect(outcome.events.length).toBe(0)
    expect(world.brokerFake.requests.length).toBe(0)
    expect(world.chat.requests.length).toBe(0)
  })

  it('rejects malformed params as invalid before any frame (R13)', async () => {
    const world = makeWorld()
    const cases: Array<Record<string, unknown>> = [
      {},
      { messages: [], maxTokens: 10 },
      { messages: 'nope', maxTokens: 10 },
      { messages: [{ role: 'system', content: { type: 'text', text: 'x' } }], maxTokens: 10 },
      { messages: [{ role: 'user', content: { type: 'text', text: 'x' } }] },
      {
        messages: [{ role: 'user', content: { type: 'text', text: 'x' } }],
        maxTokens: 0,
      },
      {
        messages: [{ role: 'user', content: { type: 'tool_result', callId: 'c' } }],
        maxTokens: 10,
      },
    ]
    for (const params of cases) {
      const outcome = await world.sampling.handle(params, callbackCtx())
      expect(outcome.ok, JSON.stringify(params)).toBe(false)
      if (!outcome.ok) {
        expect(outcome.error.code).toBe(-32602)
        expect(outcome.events.length).toBe(0)
      }
    }
    expect(world.brokerFake.requests.length).toBe(0)
  })

  it('returns a generic error when no model resolves, without internals (R13)', async () => {
    const world = makeWorld()
    const failing = new McpSamplingService({
      broker: world.brokerService,
      resolveChat: async () => ({
        error: 'UNPROCESSABLE_NO_MODEL',
        message: 'no provider has a stored API key sk-secret',
      }),
      clock: world.clock,
    })
    const outcome = await failing.handle(BASE_PARAMS, callbackCtx())
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('expected the model failure')
    expect(outcome.error.code).toBe(SAMPLING_RPC_ERROR_CODE)
    // No approval was offered (resolution precedes it) and nothing leaks.
    expect(outcome.events.length).toBe(0)
    expect(outcome.error.message).not.toContain('sk-secret')
    expect(world.brokerFake.requests.length).toBe(0)
  })

  it('reports a cancelled model stream as an error result (R15)', async () => {
    const world = makeWorld()
    const controller = new AbortController()
    world.brokerFake.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
    world.chat.enqueue([{ type: 'text.delta', delta: 'partial' }])
    const pending = world.sampling.handle(
      BASE_PARAMS,
      callbackCtx({ negotiation: negotiationCtx({ signal: controller.signal }) }),
    )
    controller.abort()
    const outcome = await pending
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('expected the cancellation error')
    expect(outcome.error.message).toBe('sampling cancelled')
  })
})
