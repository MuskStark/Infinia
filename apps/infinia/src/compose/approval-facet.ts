import { exportMarkdown, validateFormContent } from '@infinia/v2-agent'
import type {
  ProviderService,
  SessionService,
} from '@infinia/v2-agent'
import type { Clock } from '@infinia/v2-protocol'
import { ApiError } from '@infinia/v2-server'
import type { SessionRoutesDeps } from '@infinia/v2-server'

/** Page size cap shared by the facets' internal full-list sweeps. */
const PAGE_LIMIT = 200

/** The slice of {@link RouteWiring} the approval/model facets read (card
 * R2.1b wiring; extracted from `routes.ts` to keep it under the 500-line
 * rule, plan \u00a72.3 rule 5). */
export interface ApprovalFacetWiring {
  clock: Clock
  sessions: SessionService
  providers: ProviderService
  /** The workflow-run approval fallback of card R2.8c (S-10). */
  workflows?: {
    findPendingApproval(approvalId: string): {
      approvalId: string
      runId: string
      stepId: string
      callId: string
      title: string
      reason: string
      command?: string
    } | null
    resolveRunApproval(approvalId: string, decision: 'allow-once' | 'allow-always' | 'deny'): Promise<void>
  }
}

/** Models facet: the R7 existence probe over every provider's synced models. */
export async function modelExists(wiring: ApprovalFacetWiring, modelId: string): Promise<boolean> {
  let cursor: string | undefined
  for (;;) {
    const page = await wiring.providers.listAllModels({
      limit: PAGE_LIMIT,
      ...(cursor === undefined ? {} : { cursor }),
    })
    if (page.items.some((model) => model.id === modelId)) return true
    cursor = page.nextCursor ?? undefined
    if (cursor === undefined) return false
  }
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

/** Approvals facet: materializes the Approval resource from the folded state. */
export function resolveApproval(
  wiring: ApprovalFacetWiring,
): SessionRoutesDeps['approvals']['resolve'] {
  return async (approvalId, decision, form) => {
    const state = wiring.sessions.list().find((candidate) =>
      candidate.approvals.some((record) => record.approvalId === approvalId),
    )
    const record = state?.approvals.find((candidate) => candidate.approvalId === approvalId)
    if (state === undefined || record === undefined) {
      // Card R2.8c fallback: the approval may belong to a workflow run (its
      // frames live in the run log, sessionId = run id). The workflow seam
      // settles it — allow-always persists the project rule first (plan
      // §3.4 R12) — and the resource carries the run id as sessionId.
      const seam = wiring.workflows
      const pending = seam?.findPendingApproval(approvalId) ?? null
      if (seam !== undefined && pending !== null) {
        await seam.resolveRunApproval(approvalId, decision)
        return {
          id: approvalId,
          sessionId: pending.runId,
          turnId: null,
          callId: pending.callId,
          title: pending.title,
          ...(pending.command !== undefined ? { command: pending.command } : {}),
          reason: pending.reason,
          options: ['allow-once', 'allow-always', 'deny'],
          decision,
          by: 'user',
          resolvedAt: new Date(wiring.clock.now()).toISOString(),
        }
      }
      throw new ApiError({
        code: 'APPROVAL_NOT_FOUND',
        message: `no approval '${approvalId}' is pending or resolved`,
      })
    }
    if (record.decision !== null) {
      throw new ApiError({
        code: 'APPROVAL_CONFLICT',
        message: `approval '${approvalId}' is already resolved`,
      })
    }
    // S-07 R16/E12: shallow-validate the elicitation answers against the
    // requested schema BEFORE settling — a failure is 400 INVALID_FORM with
    // `details.path` at the offending field and the approval stays pending.
    if (form !== undefined && decision === 'allow-once' && record.kind === 'form' && record.form !== null) {
      const checked = validateFormContent(record.form.requestedSchema, form)
      if (!checked.ok) {
        throw new ApiError({
          code: 'INVALID_FORM',
          message: `form field '${checked.path}' is invalid: ${checked.message}`,
          details: { path: checked.path },
        })
      }
    }
    if (!wiring.sessions.resolveApproval(approvalId, decision, form)) {
      // Pending at fold time but settled between the check and the resolve
      // (deadline, cancellation): the same 409 an already-resolved id gets.
      throw new ApiError({
        code: 'APPROVAL_CONFLICT',
        message: `approval '${approvalId}' is already resolved`,
      })
    }
    return {
      id: approvalId,
      sessionId: state.id,
      turnId: record.turnId,
      callId: record.callId,
      title: record.title,
      ...(record.command === null ? {} : { command: record.command }),
      kind: record.kind,
      ...(record.form === null ? {} : { form: record.form }),
      reason: record.reason,
      options: [...record.options],
      decision,
      by: 'user',
      resolvedAt: new Date(wiring.clock.now()).toISOString(),
    }
  }
}
