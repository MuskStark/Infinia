import type { ApprovalRequest, ApprovalRequestOptions, ApprovalResolution, Clock, ClockTimer, PermissionBroker } from '@infinia/v2-protocol'

/** The user-facing decisions of `resolveApproval` (S-03/S-15: Approval.decision). */
export type ApprovalDecision = ApprovalResolution['decision']

/**
 * The per-session "broker connection" of R1.6 (S-03): an in-core
 * `PermissionBroker` that the session's `PermissionBrokerService` negotiates
 * against. It keeps one settle function per pending approval id;
 * `SessionService.resolveApproval` completes it with the user's decision.
 * Fail-closed contract of the port (plan §3.4): the deadline resolves
 * `{deny, by:'timeout'}` and an aborted signal resolves `{deny, by:'cancel'}`
 * — when no resolver answers before the deadline, the waiting turn continues
 * with a denial.
 */
export class ApprovalRouter implements PermissionBroker {
  private readonly clock: Clock
  private readonly settleByApprovalId = new Map<string, (resolution: ApprovalResolution) => void>()

  constructor(clock: Clock) {
    this.clock = clock
  }

  /** Ids of approvals waiting for a decision, in request order. */
  pendingApprovalIds(): string[] {
    return [...this.settleByApprovalId.keys()]
  }

  /**
   * Completes the pending approval with a decision (S-03 R15). Returns
   * `false` when the id is unknown or already settled.
   */
  resolve(approvalId: string, resolution: ApprovalResolution): boolean {
    const settle = this.settleByApprovalId.get(approvalId)
    if (settle === undefined) return false
    settle(resolution)
    return true
  }

  // --- PermissionBroker port --------------------------------------------------

  requestApproval(request: ApprovalRequest, options: ApprovalRequestOptions): Promise<ApprovalResolution> {
    return new Promise<ApprovalResolution>((resolve) => {
      let settled = false
      let timer: ClockTimer | undefined
      const signal = options.signal
      const finish = (resolution: ApprovalResolution): void => {
        if (settled) return
        settled = true
        this.settleByApprovalId.delete(request.approvalId)
        timer?.cancel()
        signal?.removeEventListener('abort', onAbort)
        resolve(resolution)
      }
      const onAbort = (): void => {
        finish({ decision: 'deny', by: 'cancel' })
      }
      timer = this.clock.setTimeout(() => {
        finish({ decision: 'deny', by: 'timeout' })
      }, options.timeoutMs)
      if (signal !== undefined) {
        if (signal.aborted) {
          onAbort()
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.settleByApprovalId.set(request.approvalId, finish)
    })
  }
}
