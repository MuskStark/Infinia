import type { Clock } from '@infinia/v2-protocol'

/**
 * Id and envelope allocations of one turn machine (S-01 R1/R1.6): the `t_` /
 * `m_` counters — seeded past the ids already in a restored log so a restart
 * or fork never re-issues one — and the frame envelope (ts + sessionId +
 * turnId) every published frame fills in. Extracted from `machine.ts` for the
 * 500-line gate 〔2026-12-30 补 · 安全审查〕; behaviour unchanged.
 */
export class TurnAllocators {
  private nextTurnNumber: number
  private nextMessageNumber: number
  private readonly sessionId: string
  private readonly clock: Clock

  constructor(options: {
    sessionId: string
    clock: Clock
    firstTurnNumber?: number | undefined
    firstMessageNumber?: number | undefined
  }) {
    this.sessionId = options.sessionId
    this.clock = options.clock
    this.nextTurnNumber = options.firstTurnNumber ?? 1
    this.nextMessageNumber = options.firstMessageNumber ?? 1
  }

  /** The next `t_` id (R1.6: seeded past restored log ids). */
  nextTurnId(): string {
    const id = `t_${String(this.nextTurnNumber)}`
    this.nextTurnNumber += 1
    return id
  }

  /** The next `m_` id. */
  nextMessageId(): string {
    const id = `m_${String(this.nextMessageNumber)}`
    this.nextMessageNumber += 1
    return id
  }

  /** The frame envelope: `ts` sampled at publish time, ids filled in. */
  envelope(turnId: string): { ts: string; sessionId: string; turnId: string } {
    return { ts: new Date(this.clock.now()).toISOString(), sessionId: this.sessionId, turnId }
  }
}
