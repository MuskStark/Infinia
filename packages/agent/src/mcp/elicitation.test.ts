import { describe, expect, it } from 'vitest'

import {
  FakeClock,
  FakeLogger,
} from '@infinia/v2-protocol'
import type {
  ApprovalRequest,
  ApprovalRequestOptions,
  ApprovalResolution,
  Clock,
  ClockTimer,
  Event,
  PermissionBroker,
} from '@infinia/v2-protocol'

import { DEFAULT_APPROVAL_TIMEOUT_MS, PermissionBrokerService } from '../permission/broker.js'
import type { NegotiateContext, NegotiationResolution } from '../permission/broker.js'

import {
  DEFAULT_ELICITATION_RPC_CODE,
  McpElicitationService,
  validateFormContent,
} from './elicitation.js'
import type { McpCallbackContext } from './sampling.js'

/**
 * MCP `elicitation/create` handling (S-07 R16, card R2.5): the approval frame
 * (`kind:"form"` carrying the elicitation verbatim), the three server-visible
 * answers (accept/decline/cancel) and the shallow form validation. Form values
 * reach the handler through the negotiation resolution, so these tests use a
 * broker fake that can settle with a `form` payload — the production transport
 * (approval router → HTTP) provides the same field.
 */

const EPOCH = Date.parse('2026-12-03T08:00:00.000Z')

/** `PermissionBroker` fake whose settlements may carry elicitation form values. */
class FormCapableBroker implements PermissionBroker {
  readonly requests: ApprovalRequest[] = []
  private readonly pending = new Map<string, (resolution: NegotiationResolution) => void>()

  constructor(private readonly clock: Clock) {}

  /** Ids waiting for a decision, in request order. */
  pendingApprovalIds(): string[] {
    return [...this.pending.keys()]
  }

  /** Settles one pending request exactly like the production router would. */
  resolveWith(approvalId: string, resolution: NegotiationResolution): boolean {
    const settle = this.pending.get(approvalId)
    if (settle === undefined) return false
    settle(resolution)
    return true
  }

  requestApproval(
    request: ApprovalRequest,
    options: ApprovalRequestOptions,
  ): Promise<ApprovalResolution> {
    this.requests.push(request)
    return new Promise<ApprovalResolution>((resolve) => {
      let timer: ClockTimer | undefined
      let signal: AbortSignal | undefined
      const settle = (resolution: NegotiationResolution): void => {
        if (this.pending.get(request.approvalId) !== settleRef) return
        this.pending.delete(request.approvalId)
        if (timer !== undefined) this.clock.clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(resolution)
      }
      const settleRef = settle
      const onAbort = (): void => settle({ decision: 'deny', by: 'cancel' })
      timer = this.clock.setTimeout(() => settle({ decision: 'deny', by: 'timeout' }), options.timeoutMs)
      signal = options.signal
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(request.approvalId, settle)
    })
  }
}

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

const REQUESTED_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: { name: { type: 'string' } },
  required: ['name'],
}

const BASE_PARAMS: Record<string, unknown> = {
  message: 'GitHub username?',
  requestedSchema: REQUESTED_SCHEMA,
}

interface World {
  clock: FakeClock
  brokerFake: FormCapableBroker
  service: McpElicitationService
}

function makeWorld(): World {
  const clock = new FakeClock(EPOCH)
  const brokerFake = new FormCapableBroker(clock)
  const service = new McpElicitationService({
    broker: new PermissionBrokerService({ clock, broker: brokerFake, logger: new FakeLogger() }),
    clock,
    logger: new FakeLogger(),
  })
  return { clock, brokerFake, service }
}

/** Starts the handle() call and waits until the approval is pending. */
async function pendingHandle(
  world: World,
  params: Record<string, unknown>,
  ctx: McpCallbackContext,
): Promise<ReturnType<McpElicitationService['handle']>> {
  const pending = world.service.handle(params, ctx)
  for (let i = 0; i < 100 && world.brokerFake.pendingApprovalIds().length === 0; i += 1) {
    await Promise.resolve()
  }
  if (world.brokerFake.pendingApprovalIds().length === 0) {
    throw new Error('the elicitation approval never became pending')
  }
  return pending
}

function requestedFrame(events: Event[]): Extract<Event, { type: 'approval.requested' }> {
  const frame = events[0]
  if (frame === undefined || frame.type !== 'approval.requested') {
    throw new Error('expected the approval.requested frame first')
  }
  return frame
}

describe('McpElicitationService', () => {
  it('prefers the context broker — the owning session — over the constructor one (card MCP 收尾)', async () => {
    // The composition root attributes each in-flight tools/call to its
    // session, so `ctx.broker` (the session's broker service) must win.
    const clock = new FakeClock(EPOCH)
    const constructorFake = new FormCapableBroker(clock)
    const service = new McpElicitationService({
      broker: new PermissionBrokerService({ clock, broker: constructorFake, logger: new FakeLogger() }),
      clock,
      logger: new FakeLogger(),
    })
    const sessionFake = new FormCapableBroker(clock)
    const sessionBroker = new PermissionBrokerService({ clock, broker: sessionFake, logger: new FakeLogger() })
    const pending = service.handle(BASE_PARAMS, callbackCtx({ broker: sessionBroker }))
    for (let i = 0; i < 100 && sessionFake.pendingApprovalIds().length === 0; i += 1) {
      await Promise.resolve()
    }
    const approvalId = sessionFake.pendingApprovalIds()[0]
    if (approvalId === undefined) throw new Error('expected the session broker to hold the approval')
    sessionFake.resolveWith(approvalId, { decision: 'allow-once', by: 'user', form: { name: 'octocat' } })
    const outcome = await pending
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('expected accept')
    expect(outcome.result).toEqual({ action: 'accept', content: { name: 'octocat' } })
    expect(sessionFake.requests).toHaveLength(1)
    expect(constructorFake.requests).toHaveLength(0)
  })

  it('carries the form verbatim and answers accept with the validated content (E11/R16)', async () => {
    const world = makeWorld()
    const pending = pendingHandle(world, BASE_PARAMS, callbackCtx())
    const approvalId = world.brokerFake.pendingApprovalIds()[0]
    if (approvalId === undefined) throw new Error('expected a pending approval id')
    const resolution: NegotiationResolution = {
      decision: 'allow-once',
      by: 'user',
      form: { name: 'octocat' },
    }
    world.brokerFake.resolveWith(approvalId, resolution)
    const outcome = await pending

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error(`expected accept: ${outcome.error.message}`)
    expect(outcome.result).toEqual({ action: 'accept', content: { name: 'octocat' } })

    const requested = requestedFrame(outcome.events)
    expect(requested.payload.kind).toBe('form')
    expect(requested.payload.options).toEqual(['allow-once', 'deny'])
    expect(requested.payload.form).toEqual({
      message: 'GitHub username?',
      requestedSchema: REQUESTED_SCHEMA,
    })
    const resolved = outcome.events.at(-1)
    if (resolved === undefined || resolved.type !== 'approval.resolved') {
      throw new Error('expected the approval.resolved frame last')
    }
    expect(resolved.payload.decision).toBe('allow-once')
    expect(resolved.payload.by).toBe('user')
  })

  it('answers decline on deny (R16)', async () => {
    const world = makeWorld()
    const pending = pendingHandle(world, BASE_PARAMS, callbackCtx())
    const approvalId = world.brokerFake.pendingApprovalIds()[0]
    if (approvalId === undefined) throw new Error('expected a pending approval id')
    world.brokerFake.resolveWith(approvalId, { decision: 'deny', by: 'user' })
    const outcome = await pending
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.result).toEqual({ action: 'decline' })
  })

  it('answers cancel on the broker timeout (E13/R16)', async () => {
    const world = makeWorld()
    const pending = world.service.handle(BASE_PARAMS, callbackCtx())
    world.clock.advance(DEFAULT_APPROVAL_TIMEOUT_MS + 1)
    const outcome = await pending
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.result).toEqual({ action: 'cancel' })
    const resolved = outcome.events.at(-1)
    if (resolved === undefined || resolved.type !== 'approval.resolved') throw new Error('expected a resolved frame')
    expect(resolved.payload.by).toBe('timeout')
  })

  it('answers cancel on turn cancellation (R16/R17)', async () => {
    const world = makeWorld()
    const controller = new AbortController()
    const pending = world.service.handle(
      BASE_PARAMS,
      callbackCtx({ negotiation: negotiationCtx({ signal: controller.signal }) }),
    )
    controller.abort()
    const outcome = await pending
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.result).toEqual({ action: 'cancel' })
  })

  it('fails closed to cancel when an allow-once carries an invalid form (R16 defensive)', async () => {
    const world = makeWorld()
    const pending = pendingHandle(world, BASE_PARAMS, callbackCtx())
    const approvalId = world.brokerFake.pendingApprovalIds()[0]
    if (approvalId === undefined) throw new Error('expected a pending approval id')
    // No form values at all: `name` is required, so the content is unusable.
    world.brokerFake.resolveWith(approvalId, { decision: 'allow-once', by: 'user' })
    const outcome = await pending
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.result).toEqual({ action: 'cancel' })
  })

  it('rejects malformed params before any frame (R16)', async () => {
    const world = makeWorld()
    for (const params of [
      {},
      { message: 42, requestedSchema: {} },
      { message: 'hi', requestedSchema: 'nope' },
      { message: 'hi' },
    ]) {
      const outcome = await world.service.handle(params, callbackCtx())
      expect(outcome.ok, JSON.stringify(params)).toBe(false)
      if (!outcome.ok) {
        expect(outcome.error.code).toBe(DEFAULT_ELICITATION_RPC_CODE)
        expect(outcome.error.code).toBe(-32602)
        expect(outcome.events.length).toBe(0)
      }
    }
    expect(world.brokerFake.requests.length).toBe(0)
  })
})

describe('validateFormContent (R16 shallow validation)', () => {
  const fail = (schema: Record<string, unknown>, form: Record<string, string | number | boolean>): string => {
    const result = validateFormContent(schema, form)
    if (result.ok) throw new Error(`expected a rejection of ${JSON.stringify(form)}`)
    return result.path
  }

  it('rejects a value of the wrong type with a path into the field (E12)', () => {
    const schema: Record<string, unknown> = {
      type: 'object',
      properties: { age: { type: 'number', minimum: 18 } },
      required: ['age'],
    }
    expect(fail(schema, { age: 'abc' })).toBe('age')
    expect(validateFormContent(schema, { age: 21 }).ok).toBe(true)
  })

  it('enforces required, unknown keys, enum and bounds', () => {
    const schema: Record<string, unknown> = {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 5 },
        tier: { type: 'string', enum: ['free', 'pro'] },
        count: { type: 'integer', minimum: 1, maximum: 10 },
        flag: { type: 'boolean' },
      },
      required: ['name'],
    }
    expect(fail(schema, {})).toBe('name')
    expect(fail(schema, { name: 'ok', surprise: 1 })).toBe('surprise')
    expect(fail(schema, { name: 'ab', tier: 'ultra' })).toBe('tier')
    expect(fail(schema, { name: 'ab', count: 0 })).toBe('count')
    expect(fail(schema, { name: 'ab', count: 1.5 })).toBe('count')
    expect(fail(schema, { name: 'ab', flag: 'yes' })).toBe('flag')
    expect(fail(schema, { name: 'a' })).toBe('name')
    expect(fail(schema, { name: 'abcdef' })).toBe('name')
    const ok = validateFormContent(schema, { name: 'ab', tier: 'pro', count: 3, flag: true })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.content).toEqual({ name: 'ab', tier: 'pro', count: 3, flag: true })
  })

  it('ignores `format` and accepts empty content for an empty schema (自定决策)', () => {
    const schema: Record<string, unknown> = {
      type: 'object',
      properties: { email: { type: 'string', format: 'email' } },
    }
    const ok = validateFormContent(schema, { email: 'not-an-email' })
    expect(ok.ok).toBe(true)
    const empty = validateFormContent({ type: 'object' }, {})
    expect(empty.ok).toBe(true)
    if (empty.ok) expect(empty.content).toEqual({})
  })
})
