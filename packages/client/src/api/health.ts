import {
  HealthSchema,
  SetupStatusSchema,
  type Health,
  type SetupStatus,
} from '@infinia/v2-protocol'

import {
  fetchResource,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Startup routes (S-15 路由表「启动」域, 2 routes). GET /health is the only
 * route without Authorization (R1); it also answers before setup exists.
 */
export function createHealthApi(ctx: ApiContext) {
  return {
    /** GET /health — no Authorization header, no token needed (E1). */
    getHealth(options: RequestOptions = {}): Promise<Health> {
      return fetchResource(
        ctx,
        HealthSchema,
        'GET',
        '/api/v1/health',
        { skipAuth: true },
        options.signal,
      )
    },

    /** GET /setup/status — whether first-run setup is still pending. */
    getSetupStatus(options: RequestOptions = {}): Promise<SetupStatus> {
      return fetchResource(ctx, SetupStatusSchema, 'GET', '/api/v1/setup/status', {}, options.signal)
    },
  }
}

export type HealthApi = ReturnType<typeof createHealthApi>
