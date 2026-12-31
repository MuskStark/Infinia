import { createServer, type Server } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_BACKEND_PORT,
  BackendSupervisor,
  buildBackendCommand,
  generateBackendToken,
  launchHealthProof,
  probeFreePort,
  type BackendChild,
  type BackendStateEvent,
  type SpawnFn,
} from './backend.js'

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

function recorderSpawn(children: FakeChild[]): { calls: SpawnCall[]; spawn: SpawnFn } {
  const calls: SpawnCall[] = []
  const spawn: SpawnFn = (command, args, env) => {
    const child = children.shift()
    calls.push({ command, args, env })
    return child ?? fakeChild(-1)
  }
  return { calls, spawn }
}

interface SpawnCall {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

describe('buildBackendCommand', () => {
  it('assembles `serve --port <p> --web` with the default port 24058', () => {
    const command = buildBackendCommand(
      { entryPath: '/opt/infinia/cli.js', web: true },
      'a'.repeat(64),
      '1'.repeat(32),
      DEFAULT_BACKEND_PORT,
      {},
    )
    expect(command.command).toBe(process.execPath)
    expect(command.args).toEqual([
      '/opt/infinia/cli.js',
      'serve',
      '--port',
      String(DEFAULT_BACKEND_PORT),
      '--web',
    ])
    expect(command.env.INFINIA_TOKEN).toBe('a'.repeat(64))
    // R1 〔2026-12-30 补 · 安全审查〕: the per-launch health-proof nonce rides
    // alongside the token and the port.
    expect(command.env.INFINIA_LAUNCH_NONCE).toBe('1'.repeat(32))
    expect(command.env.INFINIA_PORT).toBe(String(DEFAULT_BACKEND_PORT))
    expect(command.env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('passes --data-dir and a custom port when given', () => {
    const command = buildBackendCommand(
      { entryPath: '/opt/infinia/cli.js', port: 53123, dataDir: '/tmp/infinia-data' },
      'b'.repeat(64),
      '2'.repeat(32),
      53123,
      {},
    )
    expect(command.args).toEqual([
      '/opt/infinia/cli.js',
      'serve',
      '--port',
      '53123',
      '--data-dir',
      '/tmp/infinia-data',
    ])
    expect(command.env.INFINIA_PORT).toBe('53123')
  })

  it('opens a Node inspector on the host when inspectPort is given (debug builds only)', () => {
    const command = buildBackendCommand(
      { entryPath: '/opt/infinia/cli.js', web: true, inspectPort: 9230 },
      'd'.repeat(64),
      '3'.repeat(32),
      DEFAULT_BACKEND_PORT,
      {},
    )
    // The inspector flag is a Node option, so it precedes the entry script.
    expect(command.args.slice(0, 2)).toEqual(['--inspect=127.0.0.1:9230', '/opt/infinia/cli.js'])
    expect(command.args.slice(2)).toEqual(['serve', '--port', String(DEFAULT_BACKEND_PORT), '--web'])
  })

  it('omits --data-dir and --web when unset and preserves the base env', () => {
    const command = buildBackendCommand(
      { entryPath: '/opt/infinia/cli.js' },
      'c'.repeat(64),
      '4'.repeat(32),
      24058,
      { PATH: '/bin', HOME: '/home/dev' },
    )
    expect(command.args).toEqual(['/opt/infinia/cli.js', 'serve', '--port', '24058'])
    expect(command.env.PATH).toBe('/bin')
    expect(command.env.HOME).toBe('/home/dev')
  })

  it('never passes --workspace (R1)', () => {
    const command = buildBackendCommand({ entryPath: '/x' }, 'd'.repeat(64), '5'.repeat(32), 1, {})
    expect(command.args.some((arg) => arg.includes('workspace'))).toBe(false)
  })

  it('injects the update bridge pipe and web dir env when given (更新桥通道)', () => {
    const pipeUrl = `http://127.0.0.1:54321/${'a'.repeat(64)}`
    const command = buildBackendCommand(
      {
        entryPath: '/opt/infinia/cli.js',
        desktopPipe: pipeUrl,
        webDir: '/opt/Infinia/resources/infinia-host/web/dist',
      },
      'f'.repeat(64),
      '6'.repeat(32),
      24058,
      {},
    )
    expect(command.env.INFINIA_DESKTOP_PIPE).toBe(pipeUrl)
    expect(command.env.INFINIA_WEB_DIR).toBe('/opt/Infinia/resources/infinia-host/web/dist')
  })

  it('omits the pipe and web dir env when the updater is disabled', () => {
    const command = buildBackendCommand({ entryPath: '/x' }, 'e'.repeat(64), '7'.repeat(32), 1, {})
    expect(command.env.INFINIA_DESKTOP_PIPE).toBeUndefined()
    expect(command.env.INFINIA_WEB_DIR).toBeUndefined()
  })
})

describe('generateBackendToken', () => {
  it('returns 32 bytes as hex (64 characters)', () => {
    const token = generateBackendToken()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(token).not.toBe(generateBackendToken())
  })
})

describe('probeFreePort', () => {
  it('avoids a port that is already in use', async () => {
    const blocker = await listenOn(0)
    const busyPort = portOf(blocker)
    const probed = await probeFreePort(busyPort)
    expect(probed).not.toBe(busyPort)
    await closeServer(blocker)
  })

  it('returns the preferred port when it is free', async () => {
    const blocker = await listenOn(0)
    const freePort = portOf(blocker)
    await closeServer(blocker)
    expect(await probeFreePort(freePort)).toBe(freePort)
  })
})

function listenOn(port: number): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

function portOf(server: Server): number {
  const address = server.address()
  if (typeof address === 'object' && address !== null) return address.port
  throw new Error('server has no address yet')
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve())
  })
}

describe('BackendSupervisor', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function makeSupervisor(
    children: FakeChild[],
    fetchHealth: (url: string) => Promise<{ status: number; body?: unknown }>,
    overrides: { token?: string; nonce?: string; port?: number } = {},
  ): { supervisor: BackendSupervisor; events: BackendStateEvent[]; calls: SpawnCall[] } {
    const child = children.shift()
    const { calls, spawn } = recorderSpawn(child !== undefined ? [child] : [])
    const events: BackendStateEvent[] = []
    const token = overrides.token ?? 'c'.repeat(64)
    const nonce = overrides.nonce ?? 'b'.repeat(32)
    const proof = launchHealthProof(token, nonce)
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js', web: true },
      spawn,
      fetchHealth: async (url) => {
        const response = await fetchHealth(url)
        // Our child always answers a 200 with the launch proof of this launch
        // (R2 〔2026-12-30 补 · 安全审查〕). Impostor-style answers in the
        // proof tests return an explicit body and therefore bypass this.
        if (response.status === 200 && response.body === undefined) {
          return { status: 200, body: { launchProof: proof } }
        }
        return response
      },
      generateToken: () => token,
      generateNonce: () => nonce,
      probePort: async () => overrides.port ?? DEFAULT_BACKEND_PORT,
    })
    supervisor.onState((event) => events.push(event))
    return { supervisor, events, calls }
  }

  it('reaches ready once health answers 200 (E1)', async () => {
    const child = fakeChild(4242)
    let fetchCount = 0
    const { supervisor, events, calls } = makeSupervisor([child], async () => {
      fetchCount += 1
      return { status: fetchCount >= 3 ? 200 : 503 }
    })
    const pending = supervisor.start()
    await vi.advanceTimersByTimeAsync(1000)
    await pending
    expect(events.map((event) => event.state)).toEqual(['starting', 'ready'])
    expect(supervisor.state).toBe('ready')
    expect(supervisor.pid).toBe(4242)
    expect(supervisor.port).toBe(DEFAULT_BACKEND_PORT)
    expect(supervisor.token).toBe('c'.repeat(64))
    expect(fetchCount).toBeGreaterThanOrEqual(3)
    expect(calls[0]?.args).toEqual([
      '/opt/infinia/cli.js',
      'serve',
      '--port',
      String(DEFAULT_BACKEND_PORT),
      '--web',
    ])
    expect(calls[0]?.env.INFINIA_TOKEN).toBe('c'.repeat(64))
    expect(calls[0]?.env.INFINIA_LAUNCH_NONCE).toBe('b'.repeat(32))
    expect(calls[0]?.env.INFINIA_PORT).toBe(String(DEFAULT_BACKEND_PORT))
    expect(calls[0]?.env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('polls health against the right URL', async () => {
    const urls: string[] = []
    const { supervisor } = makeSupervisor([fakeChild(1)], async (url) => {
      urls.push(url)
      return { status: 200 }
    })
    const pending = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await pending
    expect(urls[0]).toBe(`http://127.0.0.1:${DEFAULT_BACKEND_PORT}/api/v1/health`)
  })

  it('fails with the spec timeout message when health never answers (E2)', async () => {
    const { supervisor, events } = makeSupervisor([fakeChild(7)], async () => {
      throw new Error('ECONNREFUSED')
    })
    const captured = supervisor
      .start()
      .then(
        () => 'resolved',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )
    await vi.advanceTimersByTimeAsync(31000)
    expect(await captured).toBe('backend did not become healthy within 30000 ms')
    const last = events.at(-1)
    expect(last?.state).toBe('failed')
    expect(last?.message).toBe('backend did not become healthy within 30000 ms')
    expect(supervisor.state).toBe('failed')
  })

  it('fails when the child exits during startup', async () => {
    const child = fakeChild(9)
    const { supervisor, events } = makeSupervisor([child], async () => {
      throw new Error('ECONNREFUSED')
    })
    const captured = supervisor.start().then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    child.exit(3)
    await vi.advanceTimersByTimeAsync(300)
    expect(await captured).toBe('backend exited during startup (exit code 3)')
    const last = events.at(-1)
    expect(last?.state).toBe('failed')
    expect(last?.message).toBe('backend exited during startup (exit code 3)')
  })

  it('reports failure when the child exits after ready (R4)', async () => {
    const child = fakeChild(11)
    const { supervisor, events } = makeSupervisor([child], async () => ({ status: 200 }))
    const pending = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await pending
    expect(events.map((event) => event.state)).toEqual(['starting', 'ready'])
    child.exit(1)
    await vi.advanceTimersByTimeAsync(0)
    const last = events.at(-1)
    expect(last?.state).toBe('failed')
    expect(last?.message).toBe('backend exited (exit code 1)')
  })

  it('refuses a second start while running', async () => {
    const { supervisor } = makeSupervisor([fakeChild(5)], async () => ({ status: 200 }))
    const pending = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await pending
    await expect(supervisor.start()).rejects.toThrow('backend already started; use restart() instead')
  })

  it('stops the child gracefully and pushes no failure (R4: stop is silent)', async () => {
    const child = fakeChild(13)
    const { supervisor, events } = makeSupervisor([child], async () => ({ status: 200 }))
    const pending = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await pending
    await supervisor.stop()
    expect(child.killedSignals[0]).toBe('SIGTERM')
    expect(supervisor.pid).toBeNull()
    expect(events.map((event) => event.state)).toEqual(['starting', 'ready'])
    expect(supervisor.state).toBe('ready')
  })

  it('restarts with a fresh token and port (E2 retry)', async () => {
    const first = fakeChild(21)
    const second = fakeChild(22)
    const calls: SpawnCall[] = []
    const children = [first, second]
    const events: BackendStateEvent[] = []
    const tokens = ['e'.repeat(64), 'f'.repeat(64)]
    const launchNonce = 'n'.repeat(32)
    let tokenIndex = 0
    const supervisor = new BackendSupervisor({
      launch: { entryPath: '/opt/infinia/cli.js' },
      spawn: (command, args, env) => {
        const child = children.shift() ?? fakeChild(-1)
        calls.push({ command, args, env })
        return child
      },
      fetchHealth: async () => ({
        status: 200,
        body: { launchProof: launchHealthProof(tokens[Math.min(tokenIndex - 1, 1)] ?? '0'.repeat(64), launchNonce) },
      }),
      generateToken: () => {
        const token = tokens[tokenIndex]
        tokenIndex += 1
        return token ?? '0'.repeat(64)
      },
      generateNonce: () => launchNonce,
      probePort: async (preferred) => (calls.length === 0 ? preferred : 31000),
    })
    supervisor.onState((event) => events.push(event))
    const firstStart = supervisor.start()
    await vi.advanceTimersByTimeAsync(10)
    await firstStart
    expect(supervisor.token).toBe('e'.repeat(64))
    expect(supervisor.port).toBe(DEFAULT_BACKEND_PORT)
    const restarted = supervisor.restart()
    await vi.advanceTimersByTimeAsync(10)
    await restarted
    expect(supervisor.token).toBe('f'.repeat(64))
    expect(supervisor.port).toBe(31000)
    expect(supervisor.pid).toBe(22)
    expect(calls).toHaveLength(2)
    expect(first.killedSignals[0]).toBe('SIGTERM')
    expect(events.map((event) => event.state)).toEqual([
      'starting',
      'ready',
      'starting',
      'ready',
    ])
  })
})
