/// <reference types="node" />

import { existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { compose } from '../compose.js'
import { webDirFromEnv } from '../compose/env.js'
import { RemoteBindError } from '../compose/bind.js'
import { applyDevSkillRoots, watchInstalledSkillRoots } from './skill-roots.js'

import type { ComposeOptions } from '../compose.js'
import type { ParseArgsConfig } from 'node:util'

// The R4.1 / R10.19 skill-root seam lives next to the dev registry it reads.
export { applyDevSkillRoots } from './skill-roots.js'

/**
 * `infinia serve` (cards R2.1 + wiring, spec specs/cli/SPEC.md R3) plus the
 * CLI plumbing shared by every command: the usage text, the error classes
 * behind the exit-code table (usage 1 / runtime 2 / SIGINT 130), the output
 * port and the strict `parseArgs` wrapper (spec R2 — no CLI framework).
 * Since the R4.1 note on R10, a non-empty dev registration
 * (`<dataDir>/packages/dev.json`) is fed into the skill scan as a
 * development-source root set; MCP dev loading stays registration-only.
 */

export const USAGE = [
  'usage: infinia serve [--port <n>] [--host <addr>] [--data-dir <dir>] [--workspace <dir>] [--web] [--allow-remote]',
  'usage: infinia init <dir> [--name <name>] [--id <plugin-id>] [--transport stdio|http|sse] [--yes]',
  'usage: infinia validate <dir>',
  'usage: infinia build <dir> [--out <dir>]',
  'usage: infinia package <dir> [--out <file>]',
  'usage: infinia dev <dir> [--data-dir <dir>] [--remove <plugin-id>]',
].join('\n')

export interface CliOptions {
  port?: number
  host?: string
  dataDir?: string
  workspace?: string
  web: boolean
  /** `--allow-remote`: confirms a non-loopback `--host` (specs/cli R3). */
  allowRemote?: boolean
}

/** Output port of every command (spec R1: English developer messages). */
export interface CliIo {
  /** Result lines and diagnostics (stdout). */
  out(line: string): void
  /** Usage errors and runtime errors (stderr). */
  err(line: string): void
  /** Whether the process has an interactive stdin (TTY). */
  interactive: boolean
}

/** The process streams `nodeIo` writes to: the real `process` unless a test passes stand-ins. */
export interface CliProcessStreams {
  stdout: NodeJS.WriteStream
  stderr: NodeJS.WriteStream
  stdin: Pick<NodeJS.ReadStream, 'isTTY'>
}

/** The streams already guarded against a closed pipe (the guard is installed once). */
const pipeGuarded = new WeakSet<NodeJS.WriteStream>()

/**
 * A reader that closed the pipe early (`infinia cloud admin list | head -1`)
 * surfaces as EPIPE on the next write. A command-line tool ends quietly
 * there — its reader is gone — instead of dying with a stack trace; any
 * other stream error is still raised.
 */
function endOnClosedPipe(stream: NodeJS.WriteStream, exit: (code: number) => void): void {
  if (pipeGuarded.has(stream)) return
  pipeGuarded.add(stream)
  stream.on('error', (error: unknown) => {
    if (typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'EPIPE') {
      exit(0)
      return
    }
    throw error
  })
}

/** The real process streams; `interactive` is the stdin TTY check. */
export function nodeIo(
  streams: CliProcessStreams = process,
  exit: (code: number) => void = (code) => process.exit(code),
): CliIo {
  endOnClosedPipe(streams.stdout, exit)
  endOnClosedPipe(streams.stderr, exit)
  return {
    out: (line) => streams.stdout.write(`${line}\n`),
    err: (line) => streams.stderr.write(`${line}\n`),
    interactive: streams.stdin.isTTY === true,
  }
}

/** Raised for anything wrong with the command line; message includes usage. */
export class CliUsageError extends Error {
  constructor(detail: string) {
    super(`${detail}\n${USAGE}`)
    this.name = 'CliUsageError'
  }
}

/** Raised for filesystem/runtime failures the spec maps to exit code 2. */
export class CliRuntimeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliRuntimeError'
  }
}

/** Raised when SIGINT interrupts init's interactive questions (spec R13). */
export class CliSigint extends Error {
  constructor() {
    super('interrupted')
    this.name = 'CliSigint'
  }
}

/** The spec's exit-code table applied to a raised error. */
export function exitCodeFor(error: unknown): number {
  if (error instanceof CliUsageError) return 1
  if (error instanceof CliRuntimeError) return 2
  if (error instanceof CliSigint) return 130
  return 1
}

/** Option values as produced by `parseArgs`: string flags, booleans, both optional. */
export type CommandValues = Record<string, string | boolean | undefined>

/**
 * Strict `parseArgs` wrapper (spec R2 — no CLI framework): unknown flags or
 * bad values become usage errors, and a leading token equal to the command
 * name is consumed, so both the dispatcher (`['init', dir, …]`) and direct
 * handler calls parse the same way.
 */
export function parseCommandArgs(
  argv: readonly string[],
  options: NonNullable<ParseArgsConfig['options']>,
  command: string,
): { positionals: string[]; values: CommandValues } {
  const rest = argv[0] === command ? argv.slice(1) : argv
  try {
    const parsed = parseArgs({ args: [...rest], options, allowPositionals: true })
    return { positionals: parsed.positionals, values: parsed.values as CommandValues }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new CliUsageError(`infinia ${command}: ${detail}`)
  }
}

interface RawCliValues {
  port?: string | boolean
  host?: string | boolean
  'data-dir'?: string | boolean
  workspace?: string | boolean
  web?: string | boolean
  'allow-remote'?: string | boolean
}

function stringOption(value: string | boolean | undefined, flag: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value
  throw new CliUsageError(`--${flag} requires a value`)
}

function portOption(value: string | boolean | undefined): number | undefined {
  const raw = stringOption(value, 'port')
  if (raw === undefined) return undefined
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new CliUsageError(`--port must be an integer between 1 and 65535, got ${JSON.stringify(raw)}`)
  }
  return parsed
}

/** Default location of the built web bundle, relative to this CLI module. */
export function defaultWebDir(): string {
  // `src/cli/serve.ts` and `dist/cli/serve.js` both sit four levels below the
  // repository root (src|dist → infinia → apps → root), so the built web
  // bundle is `packages/web/dist` next to it (e2e-v2 static hosting step).
  return fileURLToPath(new URL('../../../../packages/web/dist', import.meta.url))
}

/** `--web` hosts the bundle only when the build output actually exists. */
function webDirWhenBuilt(): string | undefined {
  const dir = defaultWebDir()
  return existsSync(dir) && statSync(dir).isDirectory() ? dir : undefined
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  // serve keeps its own strict parse (flags may precede the command word),
  // so the shared command strip in parseCommandArgs does not apply here.
  let values: RawCliValues
  let positionals: string[]
  try {
    const parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        port: { type: 'string' },
        host: { type: 'string' },
        'data-dir': { type: 'string' },
        workspace: { type: 'string' },
        web: { type: 'boolean' },
        'allow-remote': { type: 'boolean' },
      },
    })
    values = parsed.values as RawCliValues
    positionals = parsed.positionals
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new CliUsageError(detail)
  }

  // `infinia --web` (no command) behaves exactly like `serve --web`.
  const command = positionals[0] ?? (values.web === true ? 'serve' : undefined)
  if (command !== 'serve') {
    throw new CliUsageError(`unknown command ${JSON.stringify(command ?? '')}`)
  }
  if (positionals.length > 1) {
    throw new CliUsageError('too many positional arguments')
  }

  const port = portOption(values.port)
  const host = stringOption(values.host, 'host')
  const dataDir = stringOption(values['data-dir'], 'data-dir')
  const workspace = stringOption(values.workspace, 'workspace')
  return {
    web: values.web === true,
    ...(values['allow-remote'] === true ? { allowRemote: true } : {}),
    ...(port === undefined ? {} : { port }),
    ...(host === undefined ? {} : { host }),
    ...(dataDir === undefined ? {} : { dataDir }),
    ...(workspace === undefined ? {} : { workspace }),
  }
}

/** What `serve` prints once it listens: where it is and what it bound. */
export function startupLines(
  composed: { host: string; port: number; dataDir: string; workspace: string | null; remote?: boolean },
  webDir: string | undefined,
): string[] {
  return [
    `infinia: listening on http://${composed.host}:${composed.port}`,
    `infinia: data dir ${composed.dataDir}`,
    composed.workspace === null
      ? 'infinia: no workspace bound (pass --workspace <dir>)'
      : `infinia: workspace ${composed.workspace}`,
    webDir === undefined
      ? 'infinia: API only (no web bundle; build the web app or pass --web)'
      : `infinia: web bundle ${webDir}`,
    ...(composed.remote === true
      ? ['infinia: WARNING bound to a non-loopback address; hosted pages carry no token (API only via Authorization)']
      : []),
  ]
}

/** Composes and starts the server; resolves once it is listening. */
export async function runServe(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  io: CliIo = nodeIo(),
): Promise<void> {
  const cli = parseCliArgs(argv)
  // The packaged shell points at its carried bundle through the environment;
  // the startup lines must name the directory that is really hosted.
  const webDir = cli.web ? (webDirFromEnv(env) ?? webDirWhenBuilt()) : undefined
  const options: ComposeOptions = {
    env,
    ...(cli.port === undefined ? {} : { port: cli.port }),
    ...(cli.host === undefined ? {} : { host: cli.host }),
    ...(cli.dataDir === undefined ? {} : { dataDir: cli.dataDir }),
    ...(cli.workspace === undefined ? {} : { workspace: cli.workspace }),
    ...(cli.allowRemote === undefined ? {} : { allowRemote: cli.allowRemote }),
    ...(webDir === undefined ? {} : { webDir }),
  }
  let composed: ReturnType<typeof compose>
  try {
    composed = compose(options)
  } catch (error) {
    // A refused non-loopback bind is a usage error (exit 1) that names the flag.
    if (error instanceof RemoteBindError) throw new CliUsageError(error.message)
    throw error
  }
  // Boot promises first: restored queues continue, the workspace binding,
  // the skill scan and the MCP server restore land before the first request
  // can arrive.
  await composed.providerSeed
  await composed.recovery
  // 数据设置接线卡 (specs/settings R41): the boot retention — log pruning and
  // the archive auto-clean run before the first request can arrive.
  await composed.retention
  if (composed.workspaceBind !== null) await composed.workspaceBind
  await composed.skillsScan
  await composed.mcpRestore
  // Dev plugins (R4.1 `infinia dev`) register local skill sources; a second
  // scan folds them in when any are registered. The installed packages'
  // skill roots (card R10.19, specs/packages R16) follow them in the same
  // scan pass.
  const skillRoots = { dataDir: composed.dataDir, skills: composed.skills, packageSkillRoots: composed.packageSkillRoots }
  await applyDevSkillRoots(skillRoots)
  // … and again whenever a package is installed, updated or removed while the
  // app runs: the store page shows the result at once, so the skill sources
  // must follow without a restart.
  watchInstalledSkillRoots(skillRoots, composed.bus, composed.logsUpdates.logger)
  await composed.app.listen({ port: composed.port, host: composed.host })
  // A silent successful start reads as a hang in a terminal or an IDE run
  // console, so the address and bindings are announced (R1: `infinia: ` prefix).
  for (const line of startupLines(composed, webDir)) io.out(line)
}
