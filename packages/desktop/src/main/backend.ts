import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:net'

// Backend supervisor (spec S-20 状态机节, R1–R4): spawns the `infinia serve`
// child process, waits for `GET /api/v1/health`, and reports the state machine
// (starting → ready/failed) to the main wiring, which pushes it to the
// renderer as `platform:backendState`. Everything the tests need to fake is
// injected — no real Electron here, only Node.

export const DEFAULT_BACKEND_PORT = 24058
export const HEALTH_INTERVAL_MS = 250
export const HEALTH_TIMEOUT_MS = 30000
export const KILL_GRACE_MS = 5000

export interface BackendLaunchOptions {
  /** Absolute path of the host entry (`apps/infinia/dist/main.js`). */
  entryPath: string
  /** Preferred listen port; a free port is probed before spawn (R1). */
  port?: number
  /** Optional `--data-dir`; unset walks the host CLI default (R1). */
  dataDir?: string
  /** Hosts the built web bundle from the same process (default true). */
  web?: boolean
  /** Update bridge pipe base URL (`INFINIA_DESKTOP_PIPE`, 更新桥通道节). */
  desktopPipe?: string
  /** Carried web bundle directory (`INFINIA_WEB_DIR`, packaged mode only). */
  webDir?: string

  /**
   * Loopback Node inspector port for the host child (development debugging
   * from an IDE; never set for packaged launches).
   */
  inspectPort?: number
  /**
   * Extra environment for the child, layered over the base env (R29 ④:
   * the desktop-shell proxy group reaches the host's Node fetch through
   * `NODE_USE_ENV_PROXY`/`HTTPS_PROXY` — recomputed at every launch).
   */
  extraEnv?: Record<string, string>
}

export interface BackendCommand {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

/** A fresh 32-byte random hex token per launch (R1: 概念「启动令牌」). */
export function generateBackendToken(): string {
  return randomBytes(32).toString('hex')
}

/**
 * A fresh 16-byte random hex nonce per launch (R1〔2026-12-30 补 · 安全审查〕:
 * 概念「启动 nonce」) — the second secret ingredient of the health proof, so
 * the exempt health answer can be anchored to THIS child (R2 补).
 */
export function generateLaunchNonce(): string {
  return randomBytes(16).toString('hex')
}

/**
 * The health answer's proof of identity (R2〔2026-12-30 补 · 安全审查〕, the
 * server-side twin lives in `packages/server/src/launch-proof.ts`, pinned to
 * the same fixed test vector on both sides): HMAC-SHA256 over the launch
 * nonce keyed by the launch token, lowercase hex. A port-bound impostor knows
 * neither input, and the answer reveals nothing reusable.
 */
export function launchHealthProof(launchToken: string, launchNonce: string): string {
  return createHmac('sha256', launchToken).update(launchNonce).digest('hex')
}

/** Constant-time equality for the presented proof (length leaks, content does not). */
function launchProofMatches(presented: string, expected: string): boolean {
  const left = Buffer.from(presented, 'utf8')
  const right = Buffer.from(expected, 'utf8')
  if (left.length !== right.length) {
    timingSafeEqual(right, right)
    return false
  }
  return timingSafeEqual(left, right)
}

/** The `launchProof` string of a parsed JSON body, or null when absent/foreign. */
function presentedLaunchProof(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const launchProof = (body as { launchProof?: unknown }).launchProof
  return typeof launchProof === 'string' ? launchProof : null
}

/**
 * Pure argument/env assembly for one launch: the host runs as a plain Node
 * process (the Electron binary plus `ELECTRON_RUN_AS_NODE=1`), on the command
 * line it receives `serve --port <p> [--data-dir <dir>] --web` and via env the
 * bootstrap token, the launch nonce and the port. No `--workspace` is ever
 * passed (R1).
 */
export function buildBackendCommand(
  options: BackendLaunchOptions,
  token: string,
  nonce: string,
  port: number,
  baseEnv: NodeJS.ProcessEnv = process.env,
): BackendCommand {
  // `--inspect` is a Node option and only takes effect before the script.
  const args: string[] = [
    ...(options.inspectPort === undefined ? [] : [`--inspect=127.0.0.1:${options.inspectPort}`]),
    options.entryPath,
    'serve',
    '--port',
    String(port),
  ]
  if (options.dataDir !== undefined) args.push('--data-dir', options.dataDir)
  if (options.web === true) args.push('--web')
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    INFINIA_TOKEN: token,
    INFINIA_LAUNCH_NONCE: nonce,
    INFINIA_PORT: String(port),
    ELECTRON_RUN_AS_NODE: '1',
    ...(options.desktopPipe === undefined ? {} : { INFINIA_DESKTOP_PIPE: options.desktopPipe }),
    ...(options.webDir === undefined ? {} : { INFINIA_WEB_DIR: options.webDir }),
    ...(options.extraEnv ?? {}),
  }
  return { command: process.execPath, args, env }
}

export interface BackendChild {
  pid: number
  /** Resolves with the exit code once the process is gone (null on signal). */
  readonly exited: Promise<number | null>
  kill(signal: NodeJS.Signals): boolean
}

function wrapChildProcess(child: ChildProcess): BackendChild {
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      resolve(code)
    })
  })
  return {
    pid: child.pid ?? -1,
    exited,
    kill: (signal) => child.kill(signal),
  }
}

export type SpawnFn = (command: string, args: string[], env: NodeJS.ProcessEnv) => BackendChild

/** Default spawn: the real `child_process.spawn` wrapped in `BackendChild`. */
export const nodeSpawnFn: SpawnFn = (command, args, env) =>
  wrapChildProcess(// The host's stdout/stderr go straight to wherever this process writes
  // (a terminal, or an IDE run console): a piped child nobody reads would
  // hide its startup lines and stall once the pipe buffer filled.
  nodeSpawn(command, args, { env, stdio: ['ignore', 'inherit', 'inherit'] }))

export interface HealthResponse {
  status: number
  /**
   * The parsed JSON body when the answer carried one (R2〔2026-12-30 补 ·
   * 安全审查〕: the supervisor reads `launchProof` from it). Absent for
   * non-JSON or empty bodies — a fake fetcher may omit it.
   */
  body?: unknown
}

export type HealthFetcher = (url: string) => Promise<HealthResponse>

/**
 * Default health fetch: plain `fetch`, one attempt per poll tick (R2). The
 * body is parsed best-effort — an impostor serving non-JSON simply yields no
 * proof, which the supervisor treats as "not our child".
 */
export const globalFetchHealth: HealthFetcher = async (url) => {
  const response = await fetch(url)
  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = undefined
  }
  return { status: response.status, ...(body === undefined ? {} : { body }) }
}

/**
 * Returns `preferred` when bindable, otherwise asks the OS for an ephemeral
 * port (R1: 启动前探测的空闲端口). Small race against the spawn is acceptable —
 * an occupied port surfaces as a failed health wait (E2).
 */
export async function probeFreePort(preferred: number): Promise<number> {
  const tryPort = (port: number): Promise<number | null> =>
    new Promise((resolve) => {
      const server = createServer()
      server.once('error', () => {
        server.close()
        resolve(null)
      })
      server.listen(port, '127.0.0.1', () => {
        const address = server.address()
        const actual =
          typeof address === 'object' && address !== null ? address.port : port
        server.close(() => {
          resolve(actual)
        })
      })
    })
  const preferredPort = await tryPort(preferred)
  if (preferredPort !== null) return preferredPort
  const ephemeral = await tryPort(0)
  if (ephemeral === null) throw new Error('could not probe a free port for the backend')
  return ephemeral
}

export type BackendState = 'starting' | 'ready' | 'failed'

export interface BackendStateEvent {
  state: BackendState
  message?: string
}

export type BackendStateListener = (event: BackendStateEvent) => void

export interface SupervisorOptions {
  launch: BackendLaunchOptions
  spawn?: SpawnFn
  fetchHealth?: HealthFetcher
  generateToken?: () => string
  /** Per-launch health-proof nonce (R1/R2〔2026-12-30 补 · 安全审查〕). */
  generateNonce?: () => string
  probePort?: (preferred: number) => Promise<number>
  healthIntervalMs?: number
  healthTimeoutMs?: number
  killGraceMs?: number
}

const delay = (ms: number): Promise<void> => {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Runs the backend child process and owns its state machine. `start()` (and
 * `restart()`, which is stop + fresh launch) resolve only once health answered
 * 200 with the launch proof of THIS child (R2 〔2026-12-30 补 · 安全审查〕);
 * every transition is also pushed to listeners so the main process can
 * forward `platform:backendState` (spec 状态机表).
 */
export class BackendSupervisor {
  private readonly launchOptions: BackendLaunchOptions
  private readonly spawnFn: SpawnFn
  private readonly fetchHealth: HealthFetcher
  private readonly generateToken: () => string
  private readonly generateNonce: () => string
  private readonly probePort: (preferred: number) => Promise<number>
  private readonly healthIntervalMs: number
  private readonly healthTimeoutMs: number
  private readonly killGraceMs: number

  private readonly listeners = new Set<BackendStateListener>()
  private child: BackendChild | null = null
  private stateValue: BackendState | null = null
  private stopping = false
  private exitMessage: BackendStateEvent | null = null
  private currentToken: string | null = null
  private currentNonce: string | null = null
  private currentPort: number | null = null
  private currentPid: number | null = null

  constructor(options: SupervisorOptions) {
    this.launchOptions = options.launch
    this.spawnFn = options.spawn ?? nodeSpawnFn
    this.fetchHealth = options.fetchHealth ?? globalFetchHealth
    this.generateToken = options.generateToken ?? generateBackendToken
    this.generateNonce = options.generateNonce ?? generateLaunchNonce
    this.probePort = options.probePort ?? probeFreePort
    this.healthIntervalMs = options.healthIntervalMs ?? HEALTH_INTERVAL_MS
    this.healthTimeoutMs = options.healthTimeoutMs ?? HEALTH_TIMEOUT_MS
    this.killGraceMs = options.killGraceMs ?? KILL_GRACE_MS
  }

  get state(): BackendState | null {
    return this.stateValue
  }

  get token(): string | null {
    return this.currentToken
  }

  /** The launch nonce of the current (or last) launch (R1 〔2026-12-30 补〕). */
  get nonce(): string | null {
    return this.currentNonce
  }

  get port(): number | null {
    return this.currentPort
  }

  get pid(): number | null {
    return this.currentPid
  }

  /** Registers a state listener; returns the unsubscribe function. */
  onState(listener: BackendStateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Spawns the backend and waits for health; rejects with the failure reason. */
  async start(): Promise<void> {
    if (this.child !== null) {
      throw new Error('backend already started; use restart() instead')
    }
    await this.launch()
  }

  /** R3/E2: a retry regenerates the token, re-probes the port and respawns. */
  async restart(): Promise<void> {
    await this.stop()
    await this.launch()
  }

  /**
   * Graceful shutdown: SIGTERM, one grace period, then SIGKILL — and the
   * promise resolves only once the process is really gone.
   */
  async stop(): Promise<void> {
    const child = this.child
    this.child = null
    this.currentPid = null
    if (child === null) return
    this.stopping = true
    await this.terminate(child)
  }

  /**
   * SIGTERM, one grace period, SIGKILL, then wait for the exit
   * (〔2026-12-13 补 · 代码审查〕): a child that ignores SIGTERM used to be
   * left running after the second grace period expired, and the failed
   * startup path sent SIGTERM only and never waited at all.
   */
  private async terminate(child: BackendChild): Promise<void> {
    child.kill('SIGTERM')
    if (await this.exitedWithin(child)) return
    child.kill('SIGKILL')
    await child.exited
  }

  /** Whether `child` exited within the kill grace period. */
  private exitedWithin(child: BackendChild): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let timer: NodeJS.Timeout | undefined
      const settle = (exited: boolean): void => {
        if (timer !== undefined) clearTimeout(timer)
        resolve(exited)
      }
      timer = setTimeout(() => settle(false), this.killGraceMs)
      void child.exited.then(() => settle(true))
    })
  }

  private async launch(): Promise<void> {
    this.stopping = false
    this.exitMessage = null
    const token = this.generateToken()
    const nonce = this.generateNonce()
    const preferred = this.launchOptions.port ?? DEFAULT_BACKEND_PORT
    this.setState({ state: 'starting' })
    let port: number
    try {
      port = await this.probePort(preferred)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.fail(message)
      throw new Error(message)
    }
    const command = buildBackendCommand(this.launchOptions, token, nonce, port)
    const child = this.spawnFn(command.command, command.args, command.env)
    this.child = child
    this.currentToken = token
    this.currentNonce = nonce
    this.currentPort = port
    this.currentPid = child.pid
    void child.exited.then((code) => {
      if (this.stopping || this.child !== child) return
      this.handleChildExit(code)
    })
    try {
      await this.waitUntilHealthy(port, token, nonce)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (this.stateValue === 'starting') this.fail(message)
      // The failure is already reported above; the rejection below waits
      // until the terminated child is gone, so no backend outlives the wait.
      this.stopping = true
      this.child = null
      this.currentPid = null
      await this.terminate(child)
      throw new Error(message)
    }
    this.setState({ state: 'ready' })
  }

  /**
   * Polls health every 250 ms, up to 30 s; a child exit during startup
   * short-circuits (R2). 〔2026-12-30 补 · 安全审查〕 a 200 only declares ready
   * when the answer carries the launch proof of THIS launch — anything else on
   * 200 is "not our child" (an impostor that grabbed the port in the probe
   * window) and fails the launch immediately; non-200 answers keep polling.
   */
  private async waitUntilHealthy(port: number, token: string, nonce: string): Promise<void> {
    const url = `http://127.0.0.1:${port}/api/v1/health`
    const expectedProof = launchHealthProof(token, nonce)
    const deadline = Date.now() + this.healthTimeoutMs
    for (;;) {
      const exitBefore: BackendStateEvent | null = this.exitMessage
      if (exitBefore !== null) throw new Error(exitBefore.message ?? 'backend failed during startup')
      let response: HealthResponse | null = null
      try {
        response = await this.fetchHealth(url)
      } catch {
        // Not up yet — keep polling until the deadline (R2).
      }
      if (response !== null && response.status === 200) {
        const presented = presentedLaunchProof(response.body)
        if (presented === null || !launchProofMatches(presented, expectedProof)) {
          // A 200 without our proof is a verdict, not a transient failure
          // (R2 补): fail the launch instead of falling through to ready.
          throw new Error(
            `the process on port ${port} answered health without the expected launch proof; ` +
              'another local process may have taken the port',
          )
        }
        // The child may have died while this answer was in flight — an exit
        // recorded during the wait wins over the stale answer (R2). Re-read
        // the field: `handleChildExit` mutates it across the await above.
        const exitAfter: BackendStateEvent | null = this.exitMessage
        if (exitAfter !== null) throw new Error(exitAfter.message ?? 'backend failed during startup')
        return
      }
      if (Date.now() >= deadline) {
        throw new Error(`backend did not become healthy within ${this.healthTimeoutMs} ms`)
      }
      await delay(this.healthIntervalMs)
    }
  }

  private handleChildExit(code: number | null): void {
    if (this.stateValue === 'starting') {
      const failure: BackendStateEvent = {
        state: 'failed',
        message: `backend exited during startup (exit code ${code ?? 'unknown'})`,
      }
      // waitUntilHealthy polls this so the startup wait short-circuits (R2).
      this.exitMessage = failure
      this.setState(failure)
      return
    }
    if (this.stateValue === 'ready') {
      // R4: after ready a child exit is a failure; the main wiring turns this
      // into the system notification「Backend exited」.
      this.setState({
        state: 'failed',
        message: `backend exited (exit code ${code ?? 'unknown'})`,
      })
    }
  }

  private fail(message: string): void {
    this.setState({ state: 'failed', message })
  }

  private setState(event: BackendStateEvent): void {
    this.stateValue = event.state
    for (const listener of [...this.listeners]) listener(event)
  }
}
