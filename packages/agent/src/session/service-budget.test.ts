import { describe, expect, it } from 'vitest'

import { createRig, modelSession, plainScript, T0_MS } from './orchestrator-rig.js'
import type { ScriptedStream } from '../turn/testing.js'

/**
 * The message entries' budget gate (specs/workflow R20〔2026-12-13 补〕 wiring
 * + specs/http RULES R22): `SessionServiceOptions.checkBudget` runs before a
 * message is accepted — startTurn, steer, queue and editAndResend — with the
 * SAME policy and usage source as the workflow run gate. A closed gate
 * refuses with `BUDGET_EXHAUSTED` before any frame (no auto-title patch, no
 * turn); a gate failure refuses too (fail closed, R20). Absent → unchecked.
 */

interface GateProbe {
  verdict: boolean
  calls: number
  /** When set, the gate throws instead of resolving. */
  throws?: Error
}

function gateOf(probe: GateProbe) {
  return async (): Promise<boolean> => {
    probe.calls += 1
    if (probe.throws !== undefined) throw probe.throws
    return probe.verdict
  }
}

async function rigWith(
  gate: (() => boolean | Promise<boolean>) | undefined,
  scripts: ScriptedStream[] = [plainScript(10)],
) {
  const rig = await createRig({
    scripts,
    ...(gate !== undefined ? { checkBudget: gate } : {}),
  })
  const sessionId = await modelSession(rig)
  return { rig, sessionId }
}

describe('session message budget gate (specs/workflow R20 宿主接线)', () => {
  it('an open gate lets the turn start and is consulted once per message', async () => {
    const probe: GateProbe = { verdict: true, calls: 0 }
    const { rig, sessionId } = await rigWith(gateOf(probe))
    const started = await rig.service.startTurn(sessionId, { text: '第一条' })
    expect(started.status).toBe('running')
    expect(probe.calls).toBe(1)
    await started.done
    expect(rig.published.some((event) => event.type === 'turn.started')).toBe(true)
  })

  it('a closed gate refuses startTurn with BUDGET_EXHAUSTED before any frame', async () => {
    const probe: GateProbe = { verdict: false, calls: 0 }
    const { rig, sessionId } = await rigWith(gateOf(probe))
    await expect(rig.service.startTurn(sessionId, { text: '第一条' })).rejects.toMatchObject({
      code: 'BUDGET_EXHAUSTED',
    })
    expect(probe.calls).toBe(1)
    // No auto-title patch, no turn frame: the log stays untouched.
    const frames = await rig.store.read(sessionId)
    expect(frames.some((frame) => frame.type === 'turn.started')).toBe(false)
    expect(frames.some((frame) => frame.type === 'session.updated' && 'title' in (frame.payload as { patch: object }).patch)).toBe(false)
  })

  it('a throwing gate fails closed with BUDGET_EXHAUSTED', async () => {
    const probe: GateProbe = { verdict: true, calls: 0, throws: new Error('usage store unavailable') }
    const { rig, sessionId } = await rigWith(gateOf(probe))
    await expect(rig.service.startTurn(sessionId, { text: 'x' })).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
  })

  it('without a gate the entries behave exactly as before', async () => {
    const { rig, sessionId } = await rigWith(undefined)
    const started = await rig.service.startTurn(sessionId, { text: '第一条' })
    expect(started.status).toBe('running')
    await started.done
  })

  it('steer and queue are gated as well', async () => {
    // The gate opens only for the first (start) message, then closes; the
    // turn holds until the cancel so it stays busy for the two refusals.
    const verdicts: boolean[] = [true, false, false]
    const hold: ScriptedStream = { startAt: T0_MS + 10, steps: [{ holdUntilAbort: true }] }
    const { rig, sessionId } = await rigWith(async () => verdicts.shift() ?? false, [hold])
    const first = await rig.service.startTurn(sessionId, { text: '第一条' })
    await expect(rig.service.steer(sessionId, { text: '转向' })).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
    await expect(rig.service.queue(sessionId, { text: '排队' })).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
    rig.service.cancelTurn(sessionId)
    await first.done
    // The refused steer and queue wrote no frames (no turn.queued either).
    const frames = await rig.store.read(sessionId)
    expect(frames.some((frame) => frame.type === 'turn.queued')).toBe(false)
  })

  it('editAndResend is gated before the rewind', async () => {
    const verdicts: boolean[] = [true, false]
    const { rig, sessionId } = await rigWith(async () => verdicts.shift() ?? false)
    const first = await rig.service.startTurn(sessionId, { text: '起点' })
    await first.done
    const frames = await rig.store.read(sessionId)
    const before = frames.length
    await expect(rig.service.editAndResend(sessionId, first.turnId, { text: '改写' })).rejects.toMatchObject({
      code: 'BUDGET_EXHAUSTED',
    })
    const after = await rig.store.read(sessionId)
    expect(after.length).toBe(before) // no rewoundToSeq marker, no new turn
  })

  it('two concurrent messages may both pass the gate; the machine still rejects the second', async () => {
    const probe: GateProbe = { verdict: true, calls: 0 }
    const { rig, sessionId } = await rigWith(gateOf(probe))
    // Both gate calls run concurrently and both open — the machine's own
    // guards serialize the turns (SESSION_BUSY for the second).
    const first = rig.service.startTurn(sessionId, { text: '第一条' })
    const second = rig.service.startTurn(sessionId, { text: '第二条' })
    await expect(second).rejects.toMatchObject({ code: 'SESSION_BUSY' })
    const startedFirst = await first
    rig.service.cancelTurn(sessionId)
    await startedFirst.done
    expect(probe.calls).toBe(2)
  })
})
