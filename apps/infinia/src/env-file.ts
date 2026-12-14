/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'

/**
 * The repo-root `.env` layer of the store/account configuration (specs/store
 * R1, 〔2026-12-13 补 · 三端联调〕). Only the real executable entry
 * (`dist/main.js`) loads it, right before `runCli` dispatches — `runCli`'s
 * injectable `env` signature stays intact, tests and library callers never
 * touch it. Layering order is unchanged: the real environment wins, so the
 * file only fills variables that are not set yet.
 */

/**
 * The repo-root `.env` for a module URL. The entry lives at
 * `<repo>/apps/infinia/dist/main.js` (source: `…/src/main.ts`, same depth),
 * so three levels up from the module file is the repository root. Resolved
 * from `import.meta.url`, not the cwd, so `yarn run start` (cwd = repo root)
 * and the desktop shell (cwd = packages/desktop) behave identically; in the
 * cloud image there is no `.env` and loading is a no-op.
 */
export function repoEnvFilePath(entryUrl: string): string {
  return fileURLToPath(new URL('../../../.env', entryUrl))
}

/**
 * Merges a `.env` file's assignments into `env` — the given object, mutated
 * in place and returned; `process.env` is never touched implicitly. A
 * missing (or unreadable) file is a no-op; a variable the environment
 * already sets keeps its value; a malformed line is skipped so a stray
 * edit can never crash the app. Parsing is Node's own `.env` grammar
 * (`util.parseEnv`, the engine behind `process.loadEnvFile`).
 */
export function loadEnvFileInto(path: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  let content: string
  try {
    content = readFileSync(path, 'utf8')
  } catch {
    return env
  }
  for (const [key, value] of envEntries(content)) {
    if (env[key] === undefined) env[key] = value
  }
  return env
}

/** Parses `.env` content into entries; a malformed file falls back line by line. */
function envEntries(content: string): [string, string][] {
  const entries: [string, string][] = []
  const collect = (parsed: NodeJS.Dict<string>): void => {
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined) entries.push([key, value])
    }
  }
  try {
    collect(parseEnv(content))
  } catch {
    // One bad line must not lose the good ones (nor crash the entry): retry
    // each line on its own and drop the malformed ones. Multiline quoted
    // values only survive in the whole-file path — acceptable for a fallback.
    for (const line of content.split(/\r?\n/)) {
      try {
        collect(parseEnv(line))
      } catch {
        // Malformed line: skipped.
      }
    }
  }
  return entries
}
