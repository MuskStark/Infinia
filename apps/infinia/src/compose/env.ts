import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Environment and CLI parsing for the composition root (moved out of
 * `compose.ts` so every module stays small, plan §2.3 rule 5).
 */

/** Parses `INFINIA_PORT`; absent/blank → undefined, otherwise a valid port. */
export function parsePortEnv(raw: string | undefined, source: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${source} must be an integer between 1 and 65535, got ${JSON.stringify(raw)}`)
  }
  return value
}

/** Parses `INFINIA_CORS_EXTRA_ORIGINS`: comma-separated exact origins. */
export function parseExtraOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return []
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '')
}

/** `$XDG_DATA_HOME/infinia` or `~/.local/share/infinia` when unset. */
export function defaultDataDir(env: NodeJS.ProcessEnv): string {
  const base =
    env.XDG_DATA_HOME !== undefined && env.XDG_DATA_HOME !== ''
      ? env.XDG_DATA_HOME
      : join(homedir(), '.local', 'share')
  return join(base, 'infinia')
}

export function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory()
}

/**
 * `INFINIA_WEB_DIR` (desktop packaged shell, S-20 R3.4): the carried web
 * bundle the shell points at because the CLI's repo-relative default does not
 * exist inside an installed app. Unset, blank or not a directory → undefined
 * (`--web` then simply hosts nothing).
 */
export function webDirFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.INFINIA_WEB_DIR
  return value === undefined || value === '' || !isDirectory(value) ? undefined : value
}

/**
 * Workspace root: CLI `--workspace`, else `INFINIA_WORKSPACE`, else `null`
 * (unbound; file tools then refuse path work). A given path must exist.
 */
export function resolveWorkspace(cliValue: string | undefined, env: NodeJS.ProcessEnv): string | null {
  const candidate = cliValue ?? env.INFINIA_WORKSPACE
  if (candidate === undefined || candidate === '') return null
  if (!isDirectory(candidate)) {
    throw new Error(`Workspace directory not found: ${candidate} (create it or pass --workspace <dir>).`)
  }
  return candidate
}
