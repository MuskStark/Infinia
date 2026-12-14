import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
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
 * Pure argument/env assembly for one launch: the host runs as a plain Node
 * process (the Electron binary plus `ELECTRON_RUN_AS_NODE=1`), on the command
 * line it receives `serve --port <p> [--data-dir <dir>] --web` and via env the
 * bootstrap token and the port. No `--workspace` is ever passed (R1).
 */
export function buildBackendCommand(
  options: BackendLaunchOptions,
  token: string,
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
}

export type HealthFetcher = (url: string) => Promise<HealthResponse>

/** Default health fetch: plain `fetch`, one attempt per poll tick (R2). */
export const globalFetchHealth: HealthFetcher = async (url) => {
  const response = await fetch(url)
  return { status: response.status }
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
 * 200; every transition is also pushed to listeners so the main process can
 * forward `platform:backendState` (spec 状态机表).
 */
export class BackendSupervisor {
  private readonly launchOptions: BackendLaunchOptions
  private readonly spawnFn: SpawnFn
  private readonly fetchHealth: HealthFetcher
  private readonly generateToken: () => string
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
  private currentPort: number | null = null
  private currentPid: number | null = null

  constructor(options: SupervisorOptions) {
    this.launchOptions = options.launch
    this.spawnFn = options.spawn ?? nodeSpawnFn
    this.fetchHealth = options.fetchHealth ?? globalFetchHealth
    this.generateToken = options.generateToken ?? generateBackendToken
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
    const command = buildBackendCommand(this.launchOptions, token, port)
    const child = this.spawnFn(command.command, command.args, command.env)
    this.child = child
    this.currentToken = token
    this.currentPort = port
    this.currentPid = child.pid
    void child.exited.then((code) => {
      if (this.stopping || this.child !== child) return
      this.handleChildExit(code)
    })
    try {
      await this.waitUntilHealthy(port)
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

  /** Polls health every 250 ms, up to 30 s; a child exit during startup short-circuits (R2). */
  private async waitUntilHealthy(port: number): Promise<void> {
    const url = `http://127.0.0.1:${port}/api/v1/health`
    const deadline = Date.now() + this.healthTimeoutMs
    for (;;) {
      if (this.exitMessage !== null) throw new Error(this.exitMessage.message ?? 'backend failed during startup')
      try {
        const response = await this.fetchHealth(url)
        if (response.status === 200) return
      } catch {
        // Not up yet — keep polling until the deadline (R2).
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
