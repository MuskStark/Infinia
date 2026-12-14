import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'
import type { ApprovalResolution, PermissionBroker } from '@infinia/v2-protocol'

import { PermissionBrokerService } from './broker.js'
import type { NegotiateCall, NegotiateContext } from './broker.js'

/**
 * S-03 R18〔2026-12-13 补 · 代码审查〕: a broker port that fails (rejects or
 * throws) is the same "no usable broker" case as no connection at all — the
 * approval fails closed at once instead of waiting forever.
 */
const call: NegotiateCall = {
  callId: 'c_1',
  tool: 'run-command',
  capability: { effect: 'execute', scope: 'workspace' },
  key: 'npm test',
  sandbox: 'workspace-write',
  command: 'npm test',
}

const context: NegotiateContext = {
  sessionId: 's_1',
  turnId: 't_1',
  workspaceRoot: '/tmp/ws',
  nextSeq: (() => {
    let seq = 0
    return () => ++seq
  })(),
}

function service(broker: PermissionBroker): PermissionBrokerService {
  return new PermissionBrokerService({ broker, clock: new FakeClock() })
}

describe('a failing broker port fails closed (S-03 R18)', () => {
  it('a rejected requestApproval settles as deny/timeout with both frames', async () => {
    const broker: PermissionBroker = {
      requestApproval: () => Promise.reject(new Error('approval channel closed')),
    }
    const svc = service(broker)
    const result = await svc.negotiate(call, context)
    expect(result.resolution).toEqual({ decision: 'deny', by: 'timeout' })
    expect(result.events.map((event) => event.type)).toEqual(['approval.requested', 'approval.resolved'])
    expect(svc.pendingApprovalIds()).toEqual([])
  })

  it('a requestApproval that throws synchronously settles the same way', async () => {
    const broker: PermissionBroker = {
      requestApproval: (): Promise<ApprovalResolution> => {
        throw new Error('approval channel exploded')
      },
    }
    const svc = service(broker)
    const result = await svc.negotiate(call, context)
    expect(result.resolution).toEqual({ decision: 'deny', by: 'timeout' })
    expect(svc.pendingApprovalIds()).toEqual([])
  })
})
