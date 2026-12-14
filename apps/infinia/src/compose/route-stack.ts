import type { DataRouteDeps } from '@infinia/v2-server'

import type { wireAutomation } from './automation.js'
import { wireData } from './data.js'
import { buildRouteDeps } from './routes.js'

type DataInput = Parameters<typeof wireData>[0]
type RoutesInput = Parameters<typeof buildRouteDeps>[0]

/** The pieces of the composed stack the two remaining route groups consume. */
export interface RouteStackInput {
  data: DataInput
  routes: RoutesInput
  automation: ReturnType<typeof wireAutomation>
}

export interface RouteStack {
  /** The seam behind `/api/v1/data/*`. */
  data: DataRouteDeps
  /** Boot-time log pruning + archive purge (joined by `serve`). */
  retention: Promise<void>
  routeDeps: ReturnType<typeof buildRouteDeps>
}

/**
 * 数据设置接线卡 (specs/settings R41): the data-domain maintenance and
 * WebDAV/坚果云 sync services with the boot retention application (the
 * settings facet re-runs it after every settings PATCH, so log and archive
 * retention apply without a restart), and the route seams the remaining
 * groups hang off — the workflow run-approval fallback included (R2.8c).
 */
export function wireRouteStack(input: RouteStackInput): RouteStack {
  const { data: dataInput, routes: routesInput, automation } = input
  const { data, applyRetention } = wireData(dataInput)
  const retention = applyRetention().catch((error: unknown) => {
    dataInput.logger?.warn('data retention at boot failed', { message: error instanceof Error ? error.message : String(error) })
  })
  const routeDeps = buildRouteDeps({
    ...routesInput,
    applyRetention,
    workflows: {
      findPendingApproval: (approvalId) => automation.workflows.service.findPendingApproval(approvalId),
      resolveRunApproval: (approvalId, decision) => automation.workflows.service.resolveRunApproval(approvalId, decision),
    },
  })
  return { data, retention, routeDeps }
}
