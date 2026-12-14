import type { UpdateStatus } from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyReply } from 'fastify'

import { ApiError } from '../errors.js'
import { codedToApiError } from './settings.js'

/**
 * Update routes (S-15 路由表「系统」的 updates 两行; spec S-14 rules R27–R30,
 * examples E28–E30). `GET /updates` projects the injected service's status —
 * constant `{currentVersion, status:"idle"}` without a desktop host (R28).
 * `POST /updates/install` is 202 with the status at acceptance when ready
 * (R30) and 409 `UPDATE_CONFLICT` for every other state, side-effect free
 * (E28). There is no check route: the desktop host initiates checks via the
 * update bridge (S-14 state machine) and the frontend polls `GET /updates`.
 * The service arrives through this structural interface — the composition
 * root passes the agent's `UpdateService`.
 */

/** What the update domain needs from the service (S-14 接口 table). */
export interface UpdateRouteDeps {
  /** Current projection (R27/R28). */
  status(): UpdateStatus
  /** Accepts (202, returns the acceptance status) or throws `UPDATE_CONFLICT`. */
  install(): Promise<UpdateStatus>
}

export function registerUpdatesRoutes(app: FastifyInstance, service: UpdateRouteDeps): void {
  app.get('/api/v1/updates', async () => service.status())

  app.post('/api/v1/updates/install', async (_request, reply: FastifyReply) => {
    let accepted: UpdateStatus
    try {
      accepted = await service.install()
    } catch (error) {
      throw codedToApiError(error)
    }
    return reply.code(202).send(accepted)
  })
}
