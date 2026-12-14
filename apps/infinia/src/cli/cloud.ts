import { exitCodeFor } from './serve.js'
import type { CliIo } from './serve.js'

import { runAdmin, runAudit } from '../cloud/admin.js'
import { CloudUsageError } from '../cloud/args.js'
import { runKeysShow } from '../cloud/keys.js'
import { runSeed } from '../cloud/seed.js'
import { runCloudServe } from '../cloud/serve.js'

/**
 * `infinia cloud` dispatch (card R10.20, spec specs/cli/SPEC.md R14): routes
 * the subcommand to its runner in `src/cloud/` and maps outcomes to the
 * exit-code table itself, so direct callers and the dispatcher get the same
 * codes (usage 1 / runtime 2). Both calling conventions are accepted — the
 * leading `cloud` token is optional (both shapes appear in the spec).
 */

/** The subcommands of the cloud family. */
const SUBCOMMANDS = ['serve', 'keys', 'seed', 'admin', 'audit'] as const

/** Runs one `infinia cloud <subcommand>` invocation. */
export async function runCloud(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<number> {
  try {
    // `['cloud', 'serve', …]` and `['serve', …]` are the same invocation.
    const rest = argv[0] === 'cloud' ? argv.slice(1) : argv
    const subcommand = rest[0]
    if (subcommand === undefined || !(SUBCOMMANDS as readonly string[]).includes(subcommand)) {
      throw new CloudUsageError(`unknown cloud subcommand ${JSON.stringify(subcommand ?? '')}`)
    }
    switch (subcommand) {
      case 'serve':
        await runCloudServe(rest.slice(1), env, io)
        return 0
      case 'keys':
        await runKeysShow(rest.slice(1), env, io)
        return 0
      case 'seed':
        await runSeed(rest.slice(1), env, io)
        return 0
      case 'admin':
        await runAdmin(rest.slice(1), env, io)
        return 0
      default:
        await runAudit(rest.slice(1), env, io)
        return 0
    }
  } catch (error) {
    // Same error shape as the top dispatcher (spec R1: `infinia: ` prefix).
    io.err(`infinia: ${error instanceof Error ? error.message : String(error)}`)
    return exitCodeFor(error)
  }
}
