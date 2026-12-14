import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

import { compose, DEFAULT_HOST, DEFAULT_PORT } from './compose.js'
import type { ComposeOptions } from './compose.js'

const root = mkdtempSync(join(tmpdir(), 'infinia-compose-'))
const webDir = join(root, 'web')
mkdirSync(webDir, { recursive: true })
writeFileSync(
  join(webDir, 'index.html'),
  '<!doctype html><html><head><title>infinia</title></head><body>infinia-web</body></html>',
)

/** Runs compose against a fresh temp data directory (never the home one). */
function composeIsolated(options: Omit<ComposeOptions, 'dataDir'> & { dataDir?: string }) {
  return compose({
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    ...options,
  })
}

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function envWith(extra: Record<string, string>): NodeJS.ProcessEnv {
  return { ...extra }
}

describe('compose — environment', () => {
  it('fails closed when INFINIA_TOKEN is missing', () => {
    expect(() => composeIsolated({ env: envWith({}) })).toThrow(/INFINIA_TOKEN/)
  })

  it('uses the plan defaults: port 24058, loopback host', () => {
    const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }) })
    try {
      expect(composed.port).toBe(DEFAULT_PORT)
      expect(composed.port).toBe(24058)
      expect(composed.host).toBe('127.0.0.1')
      expect(composed.host).toBe(DEFAULT_HOST)
    } finally {
      composed.close()
    }
  })

  it('reads the port from INFINIA_PORT', () => {
    const composed = composeIsolated({
      env: envWith({ INFINIA_TOKEN: 't', INFINIA_PORT: '30123' }),
    })
    try {
      expect(composed.port).toBe(30123)
    } finally {
      composed.close()
    }
  })

  it('rejects a malformed INFINIA_PORT', () => {
    expect(() =>
      composeIsolated({ env: envWith({ INFINIA_TOKEN: 't', INFINIA_PORT: 'not-a-port' }) }),
    ).toThrow(/INFINIA_PORT/)
  })

  it('exposes the CLI data dir and parses INFINIA_CORS_EXTRA_ORIGINS', async () => {
    const dataDir = join(root, 'data-explicit')
    const composed = composeIsolated({
      env: envWith({
        INFINIA_TOKEN: 't',
        INFINIA_CORS_EXTRA_ORIGINS: 'https://a.example, https://b.example',
      }),
      dataDir,
    })
    try {
      expect(composed.dataDir).toBe(dataDir)
      const allowed = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin: 'https://a.example' },
      })
      expect(allowed.headers['access-control-allow-origin']).toBe('https://a.example')
    } finally {
      composed.close()
    }
  })

  it('binds the workspace from INFINIA_WORKSPACE and rejects a missing one', () => {
    const workspace = join(root, 'workspace')
    mkdirSync(workspace, { recursive: true })
    const composed = composeIsolated({
      env: envWith({ INFINIA_TOKEN: 't', INFINIA_WORKSPACE: workspace }),
    })
    try {
      expect(composed.workspace).toBe(workspace)
    } finally {
      composed.close()
    }
    expect(() =>
      composeIsolated({
        env: envWith({ INFINIA_TOKEN: 't', INFINIA_WORKSPACE: join(root, 'missing-ws') }),
      }),
    ).toThrow(/Workspace directory not found/)
  })
})

describe('compose — composed app behaviour (S-15 E1)', () => {
  it('answers health with the app version and no token', async () => {
    const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }) })
    try {
      const res = await composed.app.inject({ method: 'GET', url: '/api/v1/health' })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.status).toBe('ok')
      expect(typeof body.version).toBe('string')
      expect(body.version.length).toBeGreaterThan(0)
    } finally {
      composed.close()
    }
  })

  it('rejects protected routes without the composed token', async () => {
    const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }) })
    try {
      const res = await composed.app.inject({ method: 'GET', url: '/api/v1/sessions' })
      expect(res.statusCode).toBe(401)
      expect(res.json().error.code).toBe('UNAUTHORIZED')
    } finally {
      composed.close()
    }
  })

  it('hosts the web bundle when webDir is given', async () => {
    const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }), webDir })
    try {
      const res = await composed.app.inject({ method: 'GET', url: '/' })
      expect(res.statusCode).toBe(200)
      expect(res.payload).toContain('infinia-web')
    } finally {
      composed.close()
    }
  })

  it('injects the host bootstrap token into the hosted page', async () => {
    const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }), webDir })
    try {
      const res = await composed.app.inject({ method: 'GET', url: '/' })
      expect(res.payload).toContain(
        '<script>window.__INFINIA__={"baseUrl":"","token":"t"}</script></head>',
      )
    } finally {
      composed.close()
    }
  })

  it('rejects a webDir that does not exist', () => {
    expect(() =>
      composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }), webDir: join(root, 'missing') }),
    ).toThrow(/not found/i)
  })
})

describe('compose — update-check timer (收尾卡 item 2, S-20 R18)', () => {
  function fakeBridge(): { checks: number; check(): Promise<string | null>; download(): Promise<void>; install(): Promise<void> } {
    return {
      checks: 0,
      async check(): Promise<string | null> {
        this.checks += 1
        return null
      },
      async download(): Promise<void> {},
      async install(): Promise<void> {},
    }
  }

  it('runs the first check after the startup delay and repeats every 6 hours', async () => {
    vi.useFakeTimers()
    try {
      const bridge = fakeBridge()
      const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }), updateBridge: bridge })
      try {
        expect(bridge.checks).toBe(0)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(bridge.checks).toBe(1)
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000)
        expect(bridge.checks).toBe(2)
      } finally {
        composed.close()
      }
      // close() stopped the chain: no further checks fire.
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000)
      expect(bridge.checks).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  // A week of fake time runs every periodic timer of a fully composed app: about
  // 2.4 s on an idle machine, past the 5 s default when the whole suite runs in
  // parallel. The budget follows the work; the assertion is unchanged.
  it(
    'schedules nothing without a bridge (S-14 R28)',
    async () => {
      vi.useFakeTimers()
      try {
        const composed = composeIsolated({ env: envWith({ INFINIA_TOKEN: 't' }) })
        try {
          // A full week passes without any internal timer-driven work that the
          // update service would observe (the update bridge stays untouched —
          // there is none, and no schedule-only timer exists for updates).
          await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60 * 1000)
          expect(composed.logsUpdates.updates.status().status).toBe('idle')
        } finally {
          composed.close()
        }
      } finally {
        vi.useRealTimers()
      }
    },
    20_000,
  )
})
