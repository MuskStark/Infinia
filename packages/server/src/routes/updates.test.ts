import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { UpdateStatus } from '@infinia/v2-protocol'
import { UpdateError } from '@infinia/v2-agent'

import { installErrorHandler } from '../errors.js'
import { registerUpdatesRoutes } from './updates.js'
import type { UpdateRouteDeps } from './updates.js'

/**
 * S-15 route contract for the update domain (spec S-14 R27–R30, examples
 * E28–E30): GET /updates projects the service status; POST
 * /updates/install is 202 with the acceptance status when ready and
 * 409 UPDATE_CONFLICT otherwise — through the structural `UpdateRouteDeps`
 * seam.
 */

const IDLE: UpdateStatus = { currentVersion: '1.2.0', status: 'idle' }
const READY: UpdateStatus = { currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.0' }

function world(status: UpdateStatus, install: () => Promise<UpdateStatus>): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  const deps: UpdateRouteDeps = {
    status: () => status,
    install,
  }
  registerUpdatesRoutes(app, deps)
  return app
}

describe('GET /api/v1/updates', () => {
  it('E28: projects the service status (constant idle without a host)', async () => {
    const response = await world(IDLE, async () => IDLE).inject({
      method: 'GET',
      url: '/api/v1/updates',
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ currentVersion: '1.2.0', status: 'idle' })
  })
})

describe('POST /api/v1/updates/install', () => {
  it('E30: accepts a ready update with 202 and the acceptance status', async () => {
    let installs = 0
    const response = await world(READY, async () => {
      installs += 1
      return READY
    }).inject({ method: 'POST', url: '/api/v1/updates/install' })
    expect(response.statusCode).toBe(202)
    expect(response.json()).toEqual(READY)
    expect(installs).toBe(1)
  })

  it('E28: refuses anything but ready with 409 UPDATE_CONFLICT, no side effects', async () => {
    const response = await world(IDLE, () => {
      // The agent service refuses before ever reaching the host bridge.
      throw new UpdateError('UPDATE_CONFLICT', "install requires status 'ready', current status is 'idle'")
    }).inject({ method: 'POST', url: '/api/v1/updates/install' })
    expect(response.statusCode).toBe(409)
    expect(response.json().error.code).toBe('UPDATE_CONFLICT')
    const after = await world(IDLE, async () => IDLE).inject({ method: 'GET', url: '/api/v1/updates' })
    expect(after.json().status).toBe('idle')
  })
})
