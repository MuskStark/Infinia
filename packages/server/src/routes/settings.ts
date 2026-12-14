import type { SettingsDocument } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'

/**
 * Settings routes (S-15 路由表「设置」; spec S-14 rules R1–R7, examples E1–E9).
 * `GET` returns the whole four-group document, `PATCH` delegates validation
 * and merge semantics to the injected service and maps its coded domain
 * errors (`INVALID_KEY`, `INVALID_BODY`, each with `details.path`) onto the
 * S-15 error envelope. The service arrives through this structural interface
 * — the composition root passes the agent's `SettingsService`.
 */

/** What the settings domain needs from the service (S-14 接口 table). */
export interface SettingsRouteDeps {
  /** Complete document with defaults merged (R1/R2). */
  get(): Promise<SettingsDocument>
  /** Validated partial update; throws coded `SettingsError`s (R3–R6). */
  patch(body: unknown): Promise<SettingsDocument>
}

interface CodedCarrier {
  code?: unknown
  path?: unknown
}

/**
 * Maps a coded domain error (`SettingsError`/`NotificationError` from the
 * agent core) onto an `ApiError` carrying `details.path`; anything else is
 * rethrown untouched for the global envelope handler.
 */
export function codedToApiError(error: unknown): unknown {
  if (error instanceof ApiError) return error
  if (error instanceof Error) {
    const carrier = error as CodedCarrier
    if (typeof carrier.code === 'string') {
      const path = typeof carrier.path === 'string' ? carrier.path : undefined
      return new ApiError({
        code: carrier.code,
        message: error.message,
        ...(path === undefined ? {} : { details: { path } }),
      })
    }
  }
  return error
}

export function registerSettingsRoutes(app: FastifyInstance, service: SettingsRouteDeps): void {
  app.get('/api/v1/settings', async () => service.get())

  app.patch('/api/v1/settings', async (request) => {
    try {
      return await service.patch(request.body)
    } catch (error) {
      throw codedToApiError(error)
    }
  })
}
