/// <reference types="node" />

import type {
  ApprovalRequest,
  ApprovalRequestOptions,
  ApprovalResolution,
  Clock,
  ClockTimer,
  PermissionBroker,
} from '../misc.js'

type Decision = ApprovalResolution['decision']

interface PendingApproval {
  settle: (resolution: ApprovalResolution) => void
}

/**
 * Drivable `PermissionBroker`. Requests are recorded; answers come from
 * either the programmable auto-resolution queue (consumed immediately, in
 * order) or `resolve()` acting as the user. `timeoutMs` is honored through
 * the injected `Clock` (advance the fake clock to trigger it) and an aborted
 * `signal` settles the request as `{deny, by:'cancel'}` — both fail-closed.
 */
export class FakePermissionBroker implements PermissionBroker {
  readonly requests: ApprovalRequest[] = []

  private readonly clock: Clock
  private readonly pending = new Map<string, PendingApproval>()
  private readonly autoResolutions: ApprovalResolution[] = []

  constructor(clock: Clock) {
    this.clock = clock
  }

  /** Pre-program an immediate answer for the next `requestApproval` call. */
  enqueueAutoResolution(resolution: ApprovalResolution): void {
    this.autoResolutions.push(resolution)
  }

  /** Ids of requests waiting for a decision, in request order. */
  pendingApprovalIds(): string[] {
    return [...this.pending.keys()]
  }

  /** Decide a pending request as if the user answered (`by: 'user'`). */
  resolve(approvalId: string, decision: Decision): boolean {
    const approval = this.pending.get(approvalId)
    if (approval === undefined) return false
    approval.settle({ decision, by: 'user' })
    return true
  }

  async requestApproval(
    request: ApprovalRequest,
    options: ApprovalRequestOptions,
  ): Promise<ApprovalResolution> {
    this.requests.push(request)
    const auto = this.autoResolutions.shift()
    if (auto !== undefined) return auto

    return new Promise<ApprovalResolution>((resolve) => {
      let timer: ClockTimer | undefined
      let signal: AbortSignal | undefined
      const onAbort = (): void => {
        settle({ decision: 'deny', by: 'cancel' })
      }
      const settle = (resolution: ApprovalResolution): void => {
        if (this.pending.get(request.approvalId) !== approval) return
        this.pending.delete(request.approvalId)
        if (timer !== undefined) this.clock.clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(resolution)
      }
      const approval: PendingApproval = { settle }
      this.pending.set(request.approvalId, approval)
      timer = this.clock.setTimeout(() => {
        settle({ decision: 'deny', by: 'timeout' })
      }, options.timeoutMs)
      signal = options.signal
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }
}
