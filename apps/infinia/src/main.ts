#!/usr/bin/env node
import { loadEnvFileInto, repoEnvFilePath } from './env-file.js'
import { runCli } from './cli.js'

/**
 * Process entry for the `infinia` bin (`apps/infinia/dist/main.js`, card
 * R4.1): dispatches every command and records the spec's exit code — usage
 * or validation failure 1, runtime failure 2, SIGINT during init 130.
 */

// The repo-root `.env` is the file face of the `INFINIA_CLOUD_*` environment
// layer (specs/store R1, 〔2026-12-13 补 · 三端联调〕): loaded here, in the
// real entry only, before the CLI reads the environment. A set variable
// wins over the file; a missing file is a no-op (`yarn run start`, the
// desktop shell and a `docker run` of this image all carry no flags for it).
loadEnvFileInto(repoEnvFilePath(import.meta.url), process.env)

runCli(process.argv.slice(2))
  .then((exitCode: number) => {
    process.exitCode = exitCode
  })
  .catch((error: unknown) => {
    // Only unexpected internal errors land here; the dispatcher maps its own.
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`infinia: ${message}\n`)
    process.exitCode = 1
  })
