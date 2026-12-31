import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { KILL_GRACE_MS, BackendSupervisor, launchHealthProof } from './backend.js'
import type { BackendChild } from './backend.js'

/**
 * Backend shutdown escalation (〔2026-12-13 补 · 代码审查〕, spec S-20 状态机
 * R4): SIGTERM gets one grace period, then SIGKILL — and every stop path
 * (`stop()`, a failed startup) waits for the process to be gone.
 */

interface StubbornChild extends BackendChild {
  killedSignals: string[]
  exitedAt: number | null
}

/** A child that ignores SIGTERM and only dies some time after SIGKILL. */
function stubbornChild(pid: number, killDelayMs: number): StubbornChild {
  let resolveExit: ((code: number | null) => void) | undefined
  const exited = new Promise<number | null>((resolve) => {
    resolveExit = resolve
  })
  const killedSignals: string[] = []
  const child: StubbornChild = {
    pid,
    exited,
    killedSignals,
    exitedAt: null,
    kill: (signal) => {
      killedSignals.push(signal)
      if (signal === 'SIGKILL') {
        setTimeout(() => {
          child.exitedAt = Date.now()
          resolveExit?.(null)
        }, killDelayMs)
      }
      return true
    },
  }
  return child
}

const UNREACHABLE_HEALTH = async (): Promise<{ status: number }> => {
  throw new Error('ECONNREFUSED')
}

/**
 * A healthy child's answer carries the launch proof (R2〔2026-12-30 补 · 安全
 * 审查〕); these tests exercise shutdown escalation, so both secrets are fixed
 * and the answer is the proof-carrying 200 of OUR child.
 */
const LAUNCH_TOKEN = 'a'.repeat(64)
const LAUNCH_NONCE = 'b'.repeat(32)

const HEALTHY_PROOF_ANSWER = async (): Promise<{ status: number; body: unknown }> => ({
  status: 200,
  body: { launchProof: launchHealthProof(LAUNCH_TOKEN, LAUNCH_NONCE) },
})

describe('BackendSupervisor — SIGTERM then SIGKILL', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stop() escalates to SIGKILL after the grace period and resolves only once the child exited', async () => {
    const child = stubbornChild(31, 40)
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js' },
      spawn: () => child,
      fetchHealth: HEALTHY_PROOF_ANSWER,
      generateToken: () => LAUNCH_TOKEN,
      generateNonce: () => LAUNCH_NONCE,
      probePort: async (preferred) => preferred,
    })
    const started = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await started

    let stopped = false
    const stopping = supervisor.stop().then(() => {
      stopped = true
    })
    await vi.advanceTimersByTimeAsync(KILL_GRACE_MS - 1)
    // Inside the grace period: only SIGTERM so far, stop() still pending.
    expect(child.killedSignals).toEqual(['SIGTERM'])
    expect(stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(child.killedSignals).toEqual(['SIGTERM', 'SIGKILL'])
    // SIGKILL sent but the process is still alive: stop() keeps waiting.
    expect(stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(39)
    expect(stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await stopping
    expect(stopped).toBe(true)
    expect(child.exitedAt).not.toBeNull()
  })

  it('a failed startup escalates to SIGKILL too and rejects only after the child is gone', async () => {
    const child = stubbornChild(32, 25)
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js' },
      spawn: () => child,
      fetchHealth: async () => {
        throw new Error('ECONNREFUSED')
      },
      probePort: async (preferred) => preferred,
      healthTimeoutMs: 1000,
    })
    const started = supervisor.start().then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    await vi.advanceTimersByTimeAsync(1100)
    // The failure is reported at once; the rejection waits for the child.
    expect(supervisor.state).toBe('failed')
    expect(child.killedSignals).toEqual(['SIGTERM'])
    // Advance in small steps until the grace period has passed.
    for (let i = 0; i < 3000 && child.killedSignals.length < 2; i += 1) await vi.advanceTimersByTimeAsync(5)
    expect(child.killedSignals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(child.exitedAt).toBeNull()
    await vi.advanceTimersByTimeAsync(25)
    expect(await started).toBe('backend did not become healthy within 1000 ms')
    expect(child.exitedAt).not.toBeNull()
  })

  it('a child that honours SIGTERM is never sent SIGKILL', async () => {
    let resolveExit: ((code: number | null) => void) | undefined
    const exited = new Promise<number | null>((resolve) => {
      resolveExit = resolve
    })
    const killedSignals: string[] = []
    const child: BackendChild = {
      pid: 33,
      exited,
      kill: (signal) => {
        killedSignals.push(signal)
        resolveExit?.(0)
        return true
      },
    }
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js' },
      spawn: () => child,
      fetchHealth: UNREACHABLE_HEALTH,
      probePort: async (preferred) => preferred,
      healthTimeoutMs: 100,
    })
    const started = supervisor.start().then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    await vi.advanceTimersByTimeAsync(1000)
    expect(await started).toBe('backend did not become healthy within 100 ms')
    expect(killedSignals).toEqual(['SIGTERM'])
    await vi.advanceTimersByTimeAsync(KILL_GRACE_MS * 2)
    expect(killedSignals).toEqual(['SIGTERM'])
  })

  it('stop() leaves no grace timer behind once the child has exited', async () => {
    let resolveExit: ((code: number | null) => void) | undefined
    const exited = new Promise<number | null>((resolve) => {
      resolveExit = resolve
    })
    const child: BackendChild = {
      pid: 34,
      exited,
      kill: (signal) => {
        resolveExit?.(0)
        return signal === 'SIGTERM'
      },
    }
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js' },
      spawn: () => child,
      fetchHealth: HEALTHY_PROOF_ANSWER,
      generateToken: () => LAUNCH_TOKEN,
      generateNonce: () => LAUNCH_NONCE,
      probePort: async (preferred) => preferred,
    })
    const started = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await started
    await supervisor.stop()
    // The grace timer of the abandoned race is cleared, so nothing keeps the
    // event loop (and so a quit) alive for the rest of the grace period.
    expect(vi.getTimerCount()).toBe(0)
  })
})
