import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/broker.js'
import { ApprovalRouter } from './approval-router.js'

/**
 * The form pass-through contract (S-07 R16/R17〔2026-12-03 补〕): the
 * elicitation values carried by the resolution survive the router and the
 * broker service untouched, so the waiting MCP handler sees them. Frames
 * never carry the form — only the in-memory resolution does.
 */

const EPOCH = Date.parse('2026-12-02T08:00:00.000Z')

describe('ApprovalRouter form pass-through (S-07 R16 补)', () => {
  it('delivers the resolution form to the pending requestApproval', async () => {
    const router = new ApprovalRouter(new FakeClock(EPOCH))
    const pending = router.requestApproval(
      {
        approvalId: 'a_1',
        callId: 'form_1',
        title: 'Form request',
        reason: 'the MCP server asks you to fill in a form',
        options: ['allow-once', 'deny'],
        kind: 'form',
      },
      { timeoutMs: 120_000 },
    )
    expect(router.resolve('a_1', { decision: 'allow-once', by: 'user', form: { name: 'octocat' } })).toBe(true)
    await expect(pending).resolves.toEqual({
      decision: 'allow-once',
      by: 'user',
      form: { name: 'octocat' },
    })
  })

  it('keeps resolutions without form working unchanged', async () => {
    const router = new ApprovalRouter(new FakeClock(EPOCH))
    const pending = router.requestApproval(
      {
        approvalId: 'a_2',
        callId: 'c_1',
        title: 'Run command',
        command: 'npm test',
        reason: 'ask',
        options: ['allow-once', 'deny'],
      },
      { timeoutMs: 120_000 },
    )
    expect(router.resolve('a_2', { decision: 'deny', by: 'user' })).toBe(true)
    await expect(pending).resolves.toEqual({ decision: 'deny', by: 'user' })
  })

  it('rides the broker negotiation: the waiting handler sees the form values', async () => {
    const clock = new FakeClock(EPOCH)
    const router = new ApprovalRouter(clock)
    const broker = new PermissionBrokerService({ broker: router, clock })
    const negotiation = broker.negotiate(
      {
        callId: 'form_1',
        tool: 'elicitation',
        capability: { effect: 'read', scope: 'outside' },
        key: 'm-1',
        sandbox: 'workspace-write',
        kind: 'form',
      },
      {
        sessionId: 's_1',
        turnId: 't_1',
        workspaceRoot: null,
        nextSeq: (() => {
          let seq = 4
          return () => {
            seq += 1
            return seq
          }
        })(),
      },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(router.resolve('a_1', { decision: 'allow-once', by: 'user', form: { stars: 3 } })).toBe(true)
    const { resolution, events } = await negotiation
    expect(resolution.decision).toBe('allow-once')
    expect(resolution.form).toEqual({ stars: 3 })
    // The frames stay form-free (S-07 R17: form never enters the log).
    for (const event of events) {
      expect(JSON.stringify(event)).not.toContain('stars')
    }
  })
})
