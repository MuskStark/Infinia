import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'

/**
 * R2.11b wiring (S-14 R21–R28): the dual-write logger lands records in
 * `<dataDir>/logs/infinia.jsonl`, `GET /api/v1/logs` reads them back newest
 * first through the agent LogService, malformed query params are 400
 * INVALID_QUERY, and the update domain degrades to constant idle with a
 * 409 install refusal until the desktop shell supplies a bridge.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-logs-updates-'))

function composeFresh() {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n' },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
  })
}

function auth(composed: { token: string }): Record<string, string> {
  return { authorization: `Bearer ${composed.token}` }
}

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('compose — logs & updates (R2.11b)', () => {
  it('writes the dual logger record into <dataDir>/logs and serves it newest first', async () => {
    const composed = composeFresh()
    try {
      composed.logsUpdates.logger.info('wiring check', { scope: 'compose-test' })
      const file = join(composed.dataDir, 'logs', 'infinia.jsonl')
      expect(existsSync(file)).toBe(true)
      const response = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/logs',
        headers: auth(composed),
      })
      expect(response.statusCode).toBe(200)
      const page = response.json() as { items: Array<{ message: string; scope: string }>; nextCursor: string | null }
      expect(page.items[0]?.message).toBe('wiring check')
      expect(page.items[0]?.scope).toBe('compose-test')
      expect(page.nextCursor).toBeNull()
      expect(readFileSync(file, 'utf8')).toContain('wiring check')
    } finally {
      composed.close()
    }
  })

  it('rejects a malformed level with 400 INVALID_QUERY (S-14 E25)', async () => {
    const composed = composeFresh()
    try {
      const response = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/logs?level=fatal',
        headers: auth(composed),
      })
      expect(response.statusCode).toBe(400)
      expect(response.json().error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'level' } })
    } finally {
      composed.close()
    }
  })

  it('E28: updates degrade to idle without a bridge and refuse install', async () => {
    const composed = composeFresh()
    try {
      const status = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/updates',
        headers: auth(composed),
      })
      expect(status.statusCode).toBe(200)
      expect(status.json()).toEqual({ currentVersion: composed.logsUpdates.updates.status().currentVersion, status: 'idle' })

      const install = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/updates/install',
        headers: auth(composed),
      })
      expect(install.statusCode).toBe(409)
      expect(install.json().error.code).toBe('UPDATE_CONFLICT')
      expect(composed.logsUpdates.updates.status().status).toBe('idle')
    } finally {
      composed.close()
    }
  })

  it('E29/E30: a composed update bridge drives checking → ready → install', async () => {
    let resolveCheck: (latest: string | null) => void = () => undefined
    let resolveDownload: () => void = () => undefined
    let installs = 0
    const composed = compose({
      env: { INFINIA_TOKEN: 't0k3n' },
      dataDir: join(root, `data-bridge-${Math.random().toString(36).slice(2, 8)}`),
      updateBridge: {
        check: () =>
          new Promise<string | null>((resolve) => {
            resolveCheck = resolve
          }),
        download: () =>
          new Promise<void>((resolve) => {
            resolveDownload = resolve
          }),
        install: async () => {
          installs += 1
        },
      },
    })
    try {
      const pending = composed.logsUpdates.updates.check()
      resolveCheck('9.9.9')
      // One tick lets the service reach bridge.download() before resolving.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      resolveDownload()
      await pending
      expect(composed.logsUpdates.updates.status()).toEqual({
        currentVersion: composed.logsUpdates.updates.status().currentVersion,
        status: 'ready',
        latestVersion: '9.9.9',
      })
      const accepted = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/updates/install',
        headers: auth(composed),
      })
      expect(accepted.statusCode).toBe(202)
      expect(accepted.json().status).toBe('ready')
      expect(installs).toBe(1)
    } finally {
      composed.close()
    }
  })
})
