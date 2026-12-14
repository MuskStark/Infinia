/// <reference types="node" />

import { spawn } from 'node:child_process'
import { constants as osConstants } from 'node:os'

import type { ExecOptions, ExecPort, ExecResult } from '@infinia/v2-protocol'

/**
 * Node implementation of `ExecPort` (card R2.3): commands run under the
 * platform shell with exactly the whitelisted environment. Timeout and
 * abort send SIGTERM to the process group and escalate to SIGKILL after a
 * short grace period; per-stream output is capped at `outputLimitBytes`;
 * a shell that cannot spawn at all resolves with `exitCode: 127`.
 */

const KILL_GRACE_MS = 500
const SPAWN_FAILURE_EXIT_CODE = 127
const SIGNAL_KILL_BASE = 128

/** Per-stream capture with the byte cap; further chunks only set the flag. */
class StreamCapture {
  private readonly chunks: Buffer[] = []
  private captured = 0
  truncated = false

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    if (this.captured >= this.limit) {
      this.truncated = true
      return
    }
    if (this.captured + chunk.length > this.limit) {
      const room = this.limit - this.captured
      this.chunks.push(Buffer.from(chunk.subarray(0, room)))
      this.captured += room
      this.truncated = true
      return
    }
    // Copy: chunk buffers are recycled by the stream implementation.
    this.chunks.push(Buffer.from(chunk))
    this.captured += chunk.length
  }

  text(): string {
    return Buffer.concat(this.chunks).toString('utf8')
  }
}

function signalExitCode(signal: string): number {
  // Killed by signal: the shell convention `128 + n` (SIGTERM=15, SIGKILL=9).
  const table = osConstants.signals as Record<string, number | undefined>
  return SIGNAL_KILL_BASE + (table[signal] ?? 15)
}

/** Signal the whole process group (the shell and everything it spawned). */
function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, signal)
  } catch {
    // The group is already gone; nothing to terminate.
  }
}

/**
 * Result of a call whose signal was already aborted: nothing is spawned and
 * the answer is the one an abort produces (〔2026-12-13 补 · 代码审查〕 — an
 * already-aborted signal never emits `abort`, so the command used to run to
 * its end or its timeout).
 */
const ABORTED_RESULT: ExecResult = {
  stdout: '',
  stderr: '',
  exitCode: SIGNAL_KILL_BASE + osConstants.signals.SIGTERM,
  timedOut: false,
  truncated: false,
}

function run(command: string, options: ExecOptions): Promise<ExecResult> {
  if (options.signal?.aborted === true) return Promise.resolve({ ...ABORTED_RESULT })
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32'
    const child = spawn(isWindows ? 'cmd.exe' : '/bin/sh', isWindows ? ['/d', '/s', '/c', command] : ['-c', command], {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWindows,
    })

    const stdout = new StreamCapture(options.outputLimitBytes)
    const stderr = new StreamCapture(options.outputLimitBytes)
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))

    let timedOut = false
    let spawnFailure: string | null = null
    let closeCode: number | null = null
    let closeSignal: NodeJS.Signals | null = null
    let settled = false
    let graceTimer: NodeJS.Timeout | undefined

    const stopTimers = (): void => {
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
      if (graceTimer !== undefined) clearTimeout(graceTimer)
      options.signal?.removeEventListener('abort', onAbort)
    }

    const terminate = (): void => {
      signalGroup(child.pid, 'SIGTERM')
      graceTimer = setTimeout(() => {
        if (settled) return
        signalGroup(child.pid, 'SIGKILL')
      }, KILL_GRACE_MS)
    }

    const onAbort = (): void => terminate()
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const timeoutTimer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            if (settled) return
            timedOut = true
            terminate()
          }, options.timeoutMs)

    child.on('error', (err: Error) => {
      // The shell itself could not spawn (e.g. missing cwd): 127 per contract.
      spawnFailure = err.message
      finish()
    })

    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      closeCode = code
      closeSignal = signal
      finish()
    })

    function finish(): void {
      if (settled) return
      settled = true
      stopTimers()
      const exitCode =
        spawnFailure !== null
          ? SPAWN_FAILURE_EXIT_CODE
          : (closeCode ?? (closeSignal !== null ? signalExitCode(closeSignal) : 0))
      resolve({
        stdout: stdout.text(),
        stderr: spawnFailure !== null ? `${spawnFailure}\n` : stderr.text(),
        exitCode,
        timedOut,
        truncated: stdout.truncated || stderr.truncated,
      })
    }
  })
}

/** The node `child_process` implementation of the exec port. */
export function createNodeExecPort(): ExecPort {
  return {
    run,
  }
}
