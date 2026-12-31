import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_BACKEND_PORT,
  BackendSupervisor,
  buildBackendCommand,
  generateBackendToken,
  generateLaunchNonce,
  launchHealthProof,
  type BackendChild,
  type BackendStateEvent,
  type HealthResponse,
  type SpawnFn,
} from './backend.js'

/**
 * Launch-proof anchoring (specs/desktop R2 〔2026-12-30 补 · 安全审查〕): the
 * supervisor passes a per-launch nonce (`INFINIA_LAUNCH_NONCE`) to the child
 * and declares ready only when the exempt health answer is 200 AND its
 * `launchProof` equals `HMAC-SHA256(token, nonce)`. A local impostor that
 * grabs the port in the probe window answers 200 but cannot produce the
 * proof, so it is never declared ready — the launch fails with a clear
 * English message instead.
 */

const TOKEN = 'a'.repeat(64)
const NONCE = 'b'.repeat(32)
/** Fixed vector pinning the derivation for BOTH sides (desktop + server). */
const FIXED_VECTOR = '4341328b8e678b5af19dcc11a0c596c9878b0dba66677a35853f9e571c719c0d'

describe('launch nonce and proof derivation', () => {
  it('generates a fresh 16-byte hex nonce per call', () => {
    const nonce = generateLaunchNonce()
    expect(nonce).toMatch(/^[0-9a-f]{32}$/)
    expect(nonce).not.toBe(generateLaunchNonce())
  })

  it('derives launchHealthProof exactly as the server package does (fixed vector)', () => {
    expect(launchHealthProof(TOKEN, NONCE)).toBe(FIXED_VECTOR)
  })
})

describe('buildBackendCommand — launch nonce env', () => {
  it('injects INFINIA_LAUNCH_NONCE alongside INFINIA_TOKEN and INFINIA_PORT', () => {
    const command = buildBackendCommand(
      { entryPath: '/opt/infinia/cli.js', web: true },
      TOKEN,
      NONCE,
      DEFAULT_BACKEND_PORT,
      {},
    )
    expect(command.env.INFINIA_TOKEN).toBe(TOKEN)
    expect(command.env.INFINIA_LAUNCH_NONCE).toBe(NONCE)
    expect(command.env.INFINIA_PORT).toBe(String(DEFAULT_BACKEND_PORT))
  })

  it('keeps generateBackendToken at 32 random hex bytes (unchanged contract)', () => {
    expect(generateBackendToken()).toMatch(/^[0-9a-f]{64}$/)
  })
})

interface FakeChild extends BackendChild {
  exit(code: number | null): void
  killedSignals: string[]
}

function fakeChild(pid: number): FakeChild {
  let resolveExit: ((code: number | null) => void) | undefined
  const exited = new Promise<number | null>((resolve) => {
    resolveExit = resolve
  })
  const killedSignals: string[] = []
  return {
    pid,
    exited,
    killedSignals,
    kill: (signal) => {
      killedSignals.push(signal)
      resolveExit?.(0)
      return true
    },
    exit: (code) => {
      resolveExit?.(code)
    },
  }
}

interface SpawnCall {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

function makeSupervisor(
  children: FakeChild[],
  fetchHealth: (url: string) => Promise<HealthResponse>,
  overrides: { token?: string; nonce?: string; port?: number } = {},
): { supervisor: BackendSupervisor; events: BackendStateEvent[]; calls: SpawnCall[] } {
  const calls: SpawnCall[] = []
  const queue = [...children]
  const spawn: SpawnFn = (command, args, env) => {
    calls.push({ command, args, env })
    return queue.shift() ?? fakeChild(-1)
  }
  const events: BackendStateEvent[] = []
  const supervisor = new BackendSupervisor({
    launch: { entryPath: '/opt/infinia/cli.js', web: true },
    spawn,
    fetchHealth,
    generateToken: () => overrides.token ?? TOKEN,
    generateNonce: () => overrides.nonce ?? NONCE,
    probePort: async () => overrides.port ?? DEFAULT_BACKEND_PORT,
  })
  supervisor.onState((event) => events.push(event))
  return { supervisor, events, calls }
}

/** The health answer of OUR child: 200 carrying the proof of this launch. */
function healthyAnswer(token: string, nonce: string): HealthResponse {
  return { status: 200, body: { launchProof: launchHealthProof(token, nonce) } }
}

describe('BackendSupervisor — readiness anchored to the launched child', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('declares ready when health answers 200 with the correct proof (E31)', async () => {
    const child = fakeChild(4242)
    const { supervisor, events } = makeSupervisor([child], async () => healthyAnswer(TOKEN, NONCE))
    await supervisor.start()
    expect(supervisor.state).toBe('ready')
    expect(supervisor.nonce).toBe(NONCE)
    expect(events.map((event) => event.state)).toEqual(['starting', 'ready'])
  })

  it('fails with a clear error when a 200 answer carries no proof (impostor, E31)', async () => {
    const child = fakeChild(4243)
    const { supervisor, events } = makeSupervisor([child], async () => ({ status: 200 }))
    const captured = supervisor.start().then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    expect(await captured).toBe(
      `the process on port ${DEFAULT_BACKEND_PORT} answered health without the expected launch proof; another local process may have taken the port`,
    )
    expect(supervisor.state).toBe('failed')
    expect(events.at(-1)?.state).toBe('failed')
    expect(events.at(-1)?.message).toContain('launch proof')
    // The launched child is terminated, never left running behind the impostor.
    expect(child.killedSignals[0]).toBe('SIGTERM')
  })

  it('fails when a 200 answer carries a wrong proof (impostor guessing, E31)', async () => {
    const child = fakeChild(4244)
    const { supervisor, events } = makeSupervisor([child], async () => ({
      status: 200,
      body: { launchProof: 'f'.repeat(64) },
    }))
    const captured = supervisor.start().then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    expect(await captured).toContain('launch proof')
    expect(supervisor.state).toBe('failed')
    expect(events.at(-1)?.state).toBe('failed')
    expect(child.killedSignals[0]).toBe('SIGTERM')
  })

  it('keeps polling while answers are not 200 and goes ready once our child proves itself', async () => {
    const child = fakeChild(4245)
    let fetchCount = 0
    const { supervisor } = makeSupervisor([child], async () => {
      fetchCount += 1
      return fetchCount >= 3 ? healthyAnswer(TOKEN, NONCE) : { status: 503, body: {} }
    })
    const pending = supervisor.start()
    await vi.advanceTimersByTimeAsync(1000)
    await pending
    expect(supervisor.state).toBe('ready')
    expect(fetchCount).toBeGreaterThanOrEqual(3)
  })

  it('regenerates the nonce with the token on restart (E2 retry)', async () => {
    const first = fakeChild(21)
    const second = fakeChild(22)
    const calls: SpawnCall[] = []
    const events: BackendStateEvent[] = []
    const children = [first, second]
    const nonces = [NONCE, 'c'.repeat(32)]
    let nonceIndex = 0
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js' },
      spawn: (command, args, env) => {
        calls.push({ command, args, env })
        return children.shift() ?? fakeChild(-1)
      },
      fetchHealth: async () => healthyAnswer(TOKEN, nonces[Math.min(nonceIndex - 1, 1)] ?? NONCE),
      generateToken: () => TOKEN,
      generateNonce: () => {
        const nonce = nonces[nonceIndex]
        nonceIndex += 1
        return nonce ?? NONCE
      },
      probePort: async (preferred) => preferred,
    })
    supervisor.onState((event) => events.push(event))
    const firstStart = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await firstStart
    expect(supervisor.nonce).toBe(NONCE)
    const restarted = supervisor.restart()
    await vi.advanceTimersByTimeAsync(10)
    await restarted
    expect(supervisor.state).toBe('ready')
    expect(supervisor.nonce).toBe('c'.repeat(32))
    expect(calls).toHaveLength(2)
    expect(calls[0]?.env.INFINIA_LAUNCH_NONCE).toBe(NONCE)
    expect(calls[1]?.env.INFINIA_LAUNCH_NONCE).toBe('c'.repeat(32))
    expect(events.map((event) => event.state)).toEqual(['starting', 'ready', 'starting', 'ready'])
  })
})
