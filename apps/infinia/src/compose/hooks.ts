import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createNodeHooksPort } from '@infinia/v2-adapters'
import { HooksFileSchema } from '@infinia/v2-protocol'
import type { Logger } from '@infinia/v2-protocol'
import type { HooksRuntime } from '@infinia/v2-agent'

/**
 * Hook runtime loader (specs/hooks/SPEC.md R1, card C16): reads
 * `<dataDir>/hooks.json` ONCE at boot, validates it against the protocol
 * schema, and pairs the definitions with the node process port. A missing
 * file is the normal unconfigured state (no hooks, no log); a present-but-
 * broken file degrades to no hooks with exactly one warning — the host
 * always starts. Loaded once: definition changes need a restart (no hot
 * reload in phase 1).
 */

export const HOOKS_FILE_NAME = 'hooks.json'

/** Loads the hook runtime, or `undefined` when no usable definitions exist. */
export function loadHooksRuntime(options: { dataDir: string; logger: Logger }): HooksRuntime | undefined {
  const path = join(options.dataDir, HOOKS_FILE_NAME)
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    options.logger.warn(`hooks config is unreadable; hooks are disabled`, { path, error: String(error) })
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    options.logger.warn(`hooks config is not valid JSON; hooks are disabled`, { path, error: String(error) })
    return undefined
  }
  const checked = HooksFileSchema.safeParse(parsed)
  if (!checked.success) {
    options.logger.warn(`hooks config failed schema validation; hooks are disabled`, {
      path,
      issues: checked.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ').slice(0, 500),
    })
    return undefined
  }
  if (checked.data.hooks.length === 0) return undefined
  return {
    definitions: checked.data.hooks,
    port: createNodeHooksPort(),
  }
}
