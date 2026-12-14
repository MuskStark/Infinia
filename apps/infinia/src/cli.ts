/// <reference types="node" />

import { CliSigint, CliUsageError, exitCodeFor, nodeIo, runServe } from './cli/serve.js'
import { runInit } from './cli/init.js'
import { runValidate } from './cli/validate.js'
import { runBuild } from './cli/build.js'
import { runPackage } from './cli/package.js'
import { runDev } from './cli/dev.js'
import { runCloud } from './cli/cloud.js'

import type { CliIo } from './cli/serve.js'

/**
 * `infinia` command dispatch (card R4.1, spec specs/cli/SPEC.md 命令表/R2).
 * `cli/` holds the per-command implementations; this module only routes the
 * first positional to its command and maps outcomes/errors to the spec's
 * exit codes (0 success · 1 usage or validation · 2 runtime · 130 SIGINT).
 */

export {
  CliRuntimeError,
  CliSigint,
  CliUsageError,
  defaultWebDir,
  exitCodeFor,
  nodeIo,
  parseCliArgs,
  USAGE,
} from './cli/serve.js'
export type { CliIo, CliOptions } from './cli/serve.js'

const COMMANDS = ['serve', 'init', 'validate', 'build', 'package', 'dev', 'cloud'] as const

/** Runs one `infinia` invocation and returns its exit code. */
export async function runCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  io: CliIo = nodeIo(),
): Promise<number> {
  try {
    const command = argv[0]
    // `infinia --web` (option first, no command) is serve shorthand; a bare
    // `infinia` falls through to serve's usage error.
    if (command !== undefined && !command.startsWith('-') && !(COMMANDS as readonly string[]).includes(command)) {
      throw new CliUsageError(`unknown command ${JSON.stringify(command)}`)
    }
    switch (command) {
      case 'serve':
        await runServe(argv, env, io)
        return 0
      case 'init':
        return await runInit(argv, io)
      case 'validate':
        return runValidate(argv, io)
      case 'build':
        return await runBuild(argv, io)
      case 'package':
        return await runPackage(argv, io)
      case 'dev':
        return await runDev(argv, io, env)
      case 'cloud':
        return await runCloud(argv.slice(1), env, io)
      default:
        // No leading command: serve's own parser answers (incl. `--web`).
        await runServe(argv, env, io)
        return 0
    }
  } catch (error) {
    if (error instanceof CliSigint) {
      io.out('') // spec R13: a blank line on interrupt
    }
    io.err(`infinia: ${error instanceof Error ? error.message : String(error)}`)
    return exitCodeFor(error)
  }
}
