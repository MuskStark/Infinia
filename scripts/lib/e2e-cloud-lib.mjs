// Shared helpers of scripts/e2e-cloud.mjs (the three-way cloud/website/app
// integration run). Node built-ins only, same style as scripts/e2e-v2.mjs:
// free ports, managed child processes, step labels, non-zero exit on the
// first failure with the response status and a body excerpt.

import { spawn } from 'node:child_process'
import net from 'node:net'

/** Step timeout: one HTTP leg or one child wait. Boot polls get their own. */
export const STEP_TIMEOUT_MS = 30_000
/** Bring-up poll deadline for the two hosts' health endpoints. */
export const BOOT_TIMEOUT_MS = 20_000

/**
 * One free loopback port. The window between close and reuse is small but
 * real; every user passes its port straight to a spawn right after.
 */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
      server.close(() => resolve(port))
    })
  })
}

/** The step/assert machinery: labels the failing step, stamps each line. */
export function createRunner(label) {
  const startedAt = Date.now()
  let currentStep = 'startup'
  const elapsed = () => ((Date.now() - startedAt) / 1000).toFixed(1)
  return {
    get currentStep() {
      return currentStep
    },
    elapsedMs() {
      return Date.now() - startedAt
    },
    step(name) {
      currentStep = name
      process.stdout.write(`${label}: [t+${elapsed()}s] ${name}\n`)
    },
    assert(condition, message) {
      if (!condition) throw new Error(`step '${currentStep}': ${message}`)
    },
  }
}

/** First `max` characters of a body, newlines flattened — the failure excerpt. */
export function excerpt(text, max = 300) {
  const flat = String(text).replaceAll('\n', ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/** Race `promise` against the step timeout so a hung leg fails instead of stalling. */
export function withTimeout(promise, label, timeoutMs = STEP_TIMEOUT_MS) {
  let timer
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * One HTTP request; the response object comes back raw so callers can read
 * status, headers and body themselves. Never throws on HTTP error statuses —
 * asserting is the caller's job.
 */
export function request(url, options = {}) {
  return withTimeout(fetch(url, { ...options, redirect: 'manual' }), `${options.method ?? 'GET'} ${url}`)
}

const RETRY_PAUSE_MS = 4_000

/**
 * A request retried while the transport itself fails (`fetch failed`, a
 * reset, a timeout) — never on an HTTP status, which is an answer. Only for
 * idempotent reads: a write that failed mid-flight must not be sent twice.
 */
export async function requestWithRetry(url, options = {}, { attempts = 3 } = {}) {
  let last
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await request(url, options)
    } catch (error) {
      last = error
      if (attempt === attempts) break
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS))
    }
  }
  throw last
}

/**
 * One JSON round trip with an expected status. Returns the parsed body (or
 * the raw text for non-JSON answers); a status mismatch throws with the body
 * excerpt so the failure output names the actual answer.
 */
export async function expectJson(method, url, { headers = {}, body, expect = 200, attempts = 1 } = {}) {
  const response = await requestWithRetry(
    url,
    {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { attempts },
  )
  const text = await response.text()
  if (response.status !== expect) {
    throw new Error(`${method} ${url} answered ${response.status} (wanted ${expect}): ${excerpt(text)}`)
  }
  let json = null
  if (text !== '') {
    try {
      json = JSON.parse(text)
    } catch {
      throw new Error(`${method} ${url} answered non-JSON with ${response.status}: ${excerpt(text)}`)
    }
  }
  return { status: response.status, headers: response.headers, json, text }
}

/** The value the response set for one cookie, or `null` when it set none. */
export function cookieValueOf(headers, name) {
  for (const line of headers.getSetCookie()) {
    if (!line.startsWith(`${name}=`)) continue
    return line.slice(name.length + 1).split(';', 1)[0] ?? null
  }
  return null
}

/** A minimal cookie jar: remembers every set cookie, sends them all back. */
export class CookieJar {
  constructor() {
    this.cookies = new Map()
  }

  /** Absorbs every `Set-Cookie` of the response. */
  absorb(headers) {
    for (const line of headers.getSetCookie()) {
      const pair = line.split(';', 1)[0] ?? ''
      const equals = pair.indexOf('=')
      if (equals <= 0) continue
      this.cookies.set(pair.slice(0, equals), pair.slice(equals + 1))
    }
  }

  /** The `cookie` request header value; `''` when the jar is empty. */
  header() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
  }
}

/**
 * A managed child process: output collected for diagnostics, SIGTERM stop
 * with a SIGKILL fallback, and the exit promise for one-shot runs. Nothing is
 * mirrored live — the runner prints a tail of every process on failure.
 */
export function spawnManaged(command, args, { env = {}, label } = {}) {
  const child = spawn(command, args, {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const output = []
  child.stdout.on('data', (piece) => output.push(String(piece)))
  child.stderr.on('data', (piece) => output.push(String(piece)))
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })))
  let stopped = false
  return {
    child,
    exited,
    output,
    /** Everything the process wrote so far, as one string. */
    text() {
      return output.join('')
    },
    /** SIGTERM, then SIGKILL after 3s; resolves when the process is gone. */
    async stop() {
      if (stopped || child.exitCode !== null) {
        stopped = true
        return
      }
      stopped = true
      child.kill('SIGTERM')
      const killer = setTimeout(() => child.kill('SIGKILL'), 3000)
      await exited
      clearTimeout(killer)
    },
  }
}

/**
 * Spawns one `node <main> …` service and returns the handle. Stderr is
 * mirrored with the `label` prefix so a failure prints the host's own log.
 */
export function startNode(mainPath, args, options = {}) {
  return spawnManaged(process.execPath, [mainPath, ...args], options)
}

/**
 * Polls `probe` until it answers truthy (its return value is ignored) or the
 * deadline passes; connection refusals and non-matching answers keep it going.
 */
export async function pollUntil(probe, label, timeoutMs = BOOT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    let answer = false
    try {
      answer = (await probe()) ?? true
    } catch {
      // Host not accepting yet — keep polling until the deadline.
    }
    if (answer) return
    if (Date.now() > deadline) throw new Error(`${label} timed out after ${timeoutMs}ms`)
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
}

/**
 * Runs one child to completion and returns its exit code plus output; used
 * for the CLI one-shots (`cloud keys show`, `infinia package`).
 */
export async function runToExit(mainPath, args, options = {}) {
  const handle = startNode(mainPath, args, options)
  const exit = await withTimeout(handle.exited, `${options.label ?? args[0]} run`, STEP_TIMEOUT_MS)
  return { code: exit?.code ?? -1, stdout: handle.text(), handle }
}

/**
 * Waits until `pick(line)` matches a line of the collected output (already
 * arrived or still arriving); the first matching line is the answer.
 */
export async function waitForLine(handle, pick, label, timeoutMs = BOOT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    for (const line of handle.text().split('\n')) {
      const picked = pick(line)
      if (picked !== undefined && picked !== null) return picked
    }
    if (Date.now() > deadline) throw new Error(`${label} timed out after ${timeoutMs}ms`)
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
}

/** Extracts the `/auth/verify?token=evt_…` link from one log-mailed line. */
export function verifyLinkOf(line) {
  const match = /https?:\/\/\S*\/auth\/verify\?token=evt_[A-Za-z0-9_-]+/.exec(line)
  return match?.[0] ?? null
}
