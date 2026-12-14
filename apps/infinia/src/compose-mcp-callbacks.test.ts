import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterAll, describe, expect, it } from 'vitest'

import {
  FakeChatPort,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type {
  ApprovalRequest,
  ApprovalRequestOptions,
  ApprovalResolution,
  ClockTimer,
  Event,
  PermissionBroker,
} from '@infinia/v2-protocol'
import { McpClientAdapter } from '@infinia/v2-adapters'
import { PermissionBrokerService } from '@infinia/v2-agent'
import type { McpSessionCallbackSeam, NegotiationResolution, Tool, ToolContext } from '@infinia/v2-agent'

import { compose } from './compose.js'
import { createSystemClock } from './ports/clock.js'
import { createMcpCallbacks } from './compose/mcp-callbacks.js'

/**
 * MCP sampling/elicitation wiring end-to-end (S-07 R13–R16, card MCP 收尾):
 * the composed app's projected tools attribute their calls to the owning
 * session, `elicitation/create` becomes an `approval.requested(kind:"form")`
 * frame on that session's log, `POST /api/v1/approvals/:id` carries the form
 * through the session broker back to the MCP server, and unattributed calls
 * (the HTTP tools/call route shape) fail closed. The fixture server is the
 * self-written stdio `elicitation-server.mjs`.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-mcp-callbacks-'))
const FIXTURE = fileURLToPath(
  new URL('../../../packages/adapters/src/mcp/testing/elicitation-server.mjs', import.meta.url),
)

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const AUTH = { authorization: 'Bearer t' }

/** Polls until `check` holds or the deadline passes (fixture startup, folds). */
async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The ToolContext a direct projected-tool execution needs (no turn machine). */
function toolContext(sessionId: string, turnId: string): ToolContext {
  return {
    sessionId,
    turnId,
    callId: `c_${turnId}`,
    workspaceRoot: '',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: {
      fs: new FakeFsPort(),
      exec: new FakeExecPort(),
      http: new FakeHttpPort(),
      store: new FakeStorePort(),
    },
  }
}

/** Creates the fixture server, waits for the connection, returns its id. */
async function createFixtureServer(app: ReturnType<typeof compose>['app']): Promise<string> {
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/mcp/servers',
    headers: AUTH,
    payload: { name: 'asker', transport: 'stdio', command: process.execPath, args: [FIXTURE] },
  })
  expect(created.statusCode).toBe(201)
  const serverId = created.json().id as string
  await waitFor(async () => {
    const list = await app.inject({ method: 'GET', url: '/api/v1/mcp/servers', headers: AUTH })
    const server = (list.json().items as Array<{ id: string; status: string }>).find(
      (entry) => entry.id === serverId,
    )
    return server?.status === 'connected'
  }, `the fixture server ${serverId} to connect`)
  return serverId
}

describe('composed app MCP callbacks (S-07 R13–R16, card MCP 收尾)', () => {
  it('routes an elicitation to an approval(kind form) and the form back to the server (E11)', async () => {
    const composed = compose({
      dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
      env: { INFINIA_TOKEN: 't' },
    })
    try {
      const serverId = await createFixtureServer(composed.app)
      const sessionId = (await composed.sessions.createSession()).id
      const toolName = `mcp__${serverId}__ask`
      await waitFor(() => composed.registry.get(toolName) !== undefined, 'the projection')
      const tool = composed.registry.get(toolName)!
      const pending = tool.execute({}, toolContext(sessionId, 't_manual'))

      await waitFor(
        () =>
          composed.sessions.get(sessionId).approvals.some(
            (record) => record.decision === null && record.kind === 'form',
          ),
        'the form approval',
      )
      const approval = composed.sessions
        .get(sessionId)
        .approvals.find((record) => record.decision === null && record.kind === 'form')!
      expect(approval.form).toEqual({
        message: 'GitHub username?',
        requestedSchema: expect.objectContaining({ type: 'object' }),
      })

      const resolved = await composed.app.inject({
        method: 'POST',
        url: `/api/v1/approvals/${approval.approvalId}`,
        headers: AUTH,
        payload: { decision: 'allow-once', form: { name: 'octocat', age: 21 } },
      })
      expect(resolved.statusCode).toBe(200)
      expect(resolved.json()).toMatchObject({ decision: 'allow-once', by: 'user', kind: 'form' })

      const outcome = await pending
      expect(outcome.ok).toBe(true)
      if (outcome.ok) {
        // The fixture returns `elicitation:<JSON>`; unwrap and parse it.
        const blocks = outcome.output as Array<{ type: string; text: string }>
        const text = blocks[0]?.text ?? ''
        expect(text.startsWith('elicitation:')).toBe(true)
        const answer = JSON.parse(text.slice('elicitation:'.length)) as Record<string, unknown>
        expect(answer).toMatchObject({ action: 'accept', content: { name: 'octocat', age: 21 } })
      }
    } finally {
      composed.close()
    }
  }, 30_000)

  it('rejects an invalid form with 400 INVALID_FORM and keeps the approval pending (E12)', async () => {
    const composed = compose({
      dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
      env: { INFINIA_TOKEN: 't' },
    })
    try {
      const serverId = await createFixtureServer(composed.app)
      const sessionId = (await composed.sessions.createSession()).id
      const toolName = `mcp__${serverId}__ask`
      await waitFor(() => composed.registry.get(toolName) !== undefined, 'the projection')
      const tool = composed.registry.get(toolName)!
      const pending = tool.execute({}, toolContext(sessionId, 't_manual'))
      await waitFor(
        () => composed.sessions.get(sessionId).approvals.some((record) => record.decision === null),
        'the form approval',
      )
      const approval = composed.sessions
        .get(sessionId)
        .approvals.find((record) => record.decision === null)!

      const invalid = await composed.app.inject({
        method: 'POST',
        url: `/api/v1/approvals/${approval.approvalId}`,
        headers: AUTH,
        payload: { decision: 'allow-once', form: { name: 'x', age: 'abc' } },
      })
      expect(invalid.statusCode).toBe(400)
      expect(invalid.json().error.code).toBe('INVALID_FORM')
      expect(invalid.json().error.details).toEqual({ path: 'age' })
      const record = composed.sessions
        .get(sessionId)
        .approvals.find((candidate) => candidate.approvalId === approval.approvalId)
      expect(record?.decision).toBeNull()

      const denied = await composed.app.inject({
        method: 'POST',
        url: `/api/v1/approvals/${approval.approvalId}`,
        headers: AUTH,
        payload: { decision: 'deny' },
      })
      expect(denied.statusCode).toBe(200)
      const outcome = await pending
      expect(outcome.ok).toBe(true)
      if (outcome.ok) {
        const blocks = outcome.output as Array<{ type: string; text: string }>
        const text = blocks[0]?.text ?? ''
        const answer = JSON.parse(text.slice('elicitation:'.length)) as Record<string, unknown>
        expect(answer).toMatchObject({ action: 'decline' })
      }
    } finally {
      composed.close()
    }
  }, 30_000)
})

/**
 * A `PermissionBroker` fake the glue tests settle manually — the shape the
 * session `ApprovalRouter` provides in production.
 */
class SettleableBroker implements PermissionBroker {
  readonly requests: ApprovalRequest[] = []
  private readonly pending = new Map<string, (resolution: NegotiationResolution) => void>()

  pendingApprovalIds(): string[] {
    return [...this.pending.keys()]
  }

  settle(approvalId: string, resolution: NegotiationResolution): boolean {
    const finish = this.pending.get(approvalId)
    if (finish === undefined) return false
    finish(resolution)
    return true
  }

  requestApproval(
    request: ApprovalRequest,
    options: ApprovalRequestOptions,
  ): Promise<ApprovalResolution> {
    this.requests.push(request)
    return new Promise<ApprovalResolution>((resolve) => {
      let handle: ReturnType<typeof setTimeout> | undefined
      const timer: ClockTimer = {
        cancel: (): void => {
          if (handle !== undefined) clearTimeout(handle)
        },
      }
      const finish = (resolution: NegotiationResolution): void => {
        this.pending.delete(request.approvalId)
        timer.cancel()
        resolve(resolution)
      }
      handle = setTimeout(() => finish({ decision: 'deny', by: 'timeout' }), options.timeoutMs)
      this.pending.set(request.approvalId, finish)
    })
  }
}

describe('MCP callback glue (card MCP 收尾): attribution and fail-closed', () => {
  it('attributes sampling to the owning session broker and answers the server', async () => {
    const adapter = new McpClientAdapter({ clientVersion: '0.0.0-test' })
    const clock = createSystemClock()
    const published: Event[] = []
    const brokerFake = new SettleableBroker()
    const chat = new FakeChatPort()
    chat.enqueue([
      { type: 'text.delta', delta: 'hello' },
      { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ])
    const handle = createMcpCallbacks({
      adapter,
      clock,
      resolveChat: async () => ({
        port: chat,
        modelId: 'test-model',
        providerId: 'p_1',
        contextWindow: 32768,
        maxOutput: 4096,
        reasoning: false,
        compat: [],
      }),
      serverName: async () => 'asker',
      publishFrame: async (event) => {
        published.push(event)
      },
    })
    handle.attach()
    const signal = new AbortController().signal
    const seam: McpSessionCallbackSeam = {
      sessionId: 's_9',
      broker: new PermissionBrokerService({ clock, broker: brokerFake }),
      workspaceRoot: () => null,
      sandbox: () => 'workspace-write',
      model: () => 'test-model',
      activeTurnId: () => 't_1',
      turnSignal: () => signal,
    }
    handle.onSessionRuntime(seam)
    await handle.runtime.apply('mx', { transport: 'stdio', command: process.execPath, args: [FIXTURE] }, true)
    await waitFor(() => handle.runtime.status('mx').then((status) => status.state === 'connected'), 'connect')

    const pending = handle.runtime.callTool('mx', 'sample', {}, {
      owner: { sessionId: 's_9', turnId: 't_1' },
      signal,
    })
    await waitFor(
      () => published.some((event) => event.type === 'approval.requested'),
      'the sampling approval frame',
    )
    const requested = published.find((event) => event.type === 'approval.requested') as Extract<Event, { type: 'approval.requested' }>
    expect(requested.payload.kind).toBe('sampling')
    expect(requested.payload.options).toEqual(['allow-once', 'deny'])
    const approvalId = brokerFake.pendingApprovalIds()[0]!
    expect(brokerFake.settle(approvalId, { decision: 'allow-once', by: 'user' })).toBe(true)
    const outcome = await pending
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      // The fixture returns `sampling:<JSON>`; unwrap and parse it.
      const blocks = outcome.output as Array<{ type: string; text: string }>
      const text = blocks[0]?.text ?? ''
      expect(text.startsWith('sampling:')).toBe(true)
      const result = JSON.parse(text.slice('sampling:'.length)) as Record<string, unknown>
      expect(result).toMatchObject({ model: 'test-model', stopReason: 'endTurn', role: 'assistant' })
    }
    expect(chat.requests).toHaveLength(1)
    await adapter.dispose()
  }, 30_000)

  it('answers unattributed elicitation with cancel and refuses unattributed sampling', async () => {
    const adapter = new McpClientAdapter({ clientVersion: '0.0.0-test' })
    const handle = createMcpCallbacks({
      adapter,
      clock: createSystemClock(),
      resolveChat: async () => ({ error: 'UNPROCESSABLE_NO_MODEL', message: 'no model' }),
      serverName: async () => null,
      publishFrame: async () => {},
    })
    handle.attach()
    await handle.runtime.apply('my', { transport: 'stdio', command: process.execPath, args: [FIXTURE] }, true)
    await waitFor(() => handle.runtime.status('my').then((status) => status.state === 'connected'), 'connect')

    const elicited = await handle.runtime.callTool('my', 'ask', {})
    expect(elicited.ok).toBe(true)
    if (elicited.ok) {
      const blocks = elicited.output as Array<{ type: string; text: string }>
      const answer = JSON.parse((blocks[0]?.text ?? '').slice('elicitation:'.length)) as Record<string, unknown>
      expect(answer).toEqual({ action: 'cancel' })
    }

    const sampled = await handle.runtime.callTool('my', 'sample', {})
    expect(sampled.ok).toBe(false)
    if (!sampled.ok) {
      // The fixture's SDK prefixes the JSON-RPC error it received.
      expect(sampled.error).toMatchObject({
        code: 'UPSTREAM_MCP_FAILED',
        message: expect.stringContaining('sampling denied'),
      })
    }
    await adapter.dispose()
  }, 30_000)
})

/** Type-only guard: the projected tools stay executable through this seam. */
type ProjectedTool = Tool<unknown>
void (0 as unknown as ProjectedTool | undefined)
