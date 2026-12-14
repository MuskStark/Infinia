/// <reference types="node" />

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { createNodeExecPort } from './exec-port.js'

/**
 * Exec adapter tests (card R2.3): stream capture, env whitelist (no host
 * leakage), timeout termination (SIGTERM then SIGKILL), per-stream output
 * caps, abort-signal cancellation and `exitCode: 127` when the process
 * cannot start.
 */

const port = createNodeExecPort()

describe('exec adapter', () => {
  it('runs a shell command and captures streams and the exit code', async () => {
    const result = await port.run('echo hello; echo oops >&2; exit 3', {
      env: {},
      outputLimitBytes: 1024,
    })
    expect(result).toEqual({
      stdout: 'hello\n',
      stderr: 'oops\n',
      exitCode: 3,
      timedOut: false,
      truncated: false,
    })
  })

  it('passes exactly the whitelisted environment variables', async () => {
    process.env['INFINIA_PROBE'] = 'host-secret'
    try {
      const whitelisted = await port.run('printf "%s" "$INFINIA_ALLOWED"', {
        env: { INFINIA_ALLOWED: 'passed' },
        outputLimitBytes: 1024,
      })
      expect(whitelisted.stdout).toBe('passed')

      const leaked = await port.run('printf "%s" "${INFINIA_PROBE-}"', {
        env: {},
        outputLimitBytes: 1024,
      })
      expect(leaked.stdout).toBe('')
    } finally {
      delete process.env['INFINIA_PROBE']
    }
  })

  it('times out and terminates the process group', async () => {
    const started = Date.now()
    const result = await port.run('sleep 5', { env: {}, timeoutMs: 200, outputLimitBytes: 1024 })
    expect(result.timedOut).toBe(true)
    expect(result.exitCode).not.toBe(0)
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('escalates from SIGTERM to SIGKILL when TERM is trapped', async () => {
    const started = Date.now()
    // The busy loop ignores SIGTERM, so only the SIGKILL escalation can end it.
    const result = await port.run("trap '' TERM; while :; do :; done", {
      env: {},
      timeoutMs: 150,
      outputLimitBytes: 1024,
    })
    expect(result.timedOut).toBe(true)
    expect(Date.now() - started).toBeLessThan(5000)
  }, 10_000)

  it('truncates output at the per-stream byte cap', async () => {
    const result = await port.run('head -c 200000 /dev/zero | tr "\\0" a', {
      env: {},
      outputLimitBytes: 1000,
    })
    expect(result.exitCode).toBe(0)
    expect(result.truncated).toBe(true)
    expect(result.stdout.length).toBe(1000)
  })

  it('terminates on abort and reports the platform kill encoding', async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 150)
    const started = Date.now()
    const result = await port.run('sleep 5', {
      env: {},
      signal: controller.signal,
      outputLimitBytes: 1024,
    })
    expect(result.timedOut).toBe(false)
    expect(result.exitCode).toBe(143) // 128 + SIGTERM(15), the POSIX shell convention
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('refuses at once when the signal is already aborted, without running the command', async () => {
    // 〔2026-12-13 补 · 代码审查〕: an already-aborted signal never fires
    // `abort` again, so the command used to run to its end or its timeout.
    const controller = new AbortController()
    controller.abort()
    const marker = path.join(tmpdir(), `infinia-aborted-${process.pid}-${Date.now()}.marker`)
    const started = Date.now()
    const result = await port.run(`sleep 3; touch ${marker}`, {
      env: {},
      signal: controller.signal,
      outputLimitBytes: 1024,
    })
    expect(Date.now() - started).toBeLessThan(1000)
    expect(result).toEqual({ stdout: '', stderr: '', exitCode: 143, timedOut: false, truncated: false })
    expect(existsSync(marker)).toBe(false)
  })

  it('resolves exitCode 127 when the process cannot start', async () => {
    const missingCwd = await port.run('echo hi', {
      cwd: path.join(tmpdir(), 'infinia-missing-cwd'),
      env: {},
      outputLimitBytes: 1024,
    })
    expect(missingCwd.exitCode).toBe(127)
    expect(missingCwd.timedOut).toBe(false)
    expect(missingCwd.stderr).not.toBe('')

    const missingCommand = await port.run('infinia-missing-command-xyz', {
      env: {},
      outputLimitBytes: 1024,
    })
    expect(missingCommand.exitCode).toBe(127)
    expect(missingCommand.stderr).not.toBe('')
  })
})
