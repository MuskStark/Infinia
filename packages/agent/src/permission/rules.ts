import { z } from 'zod'
import type { FsPort, Logger } from '@infinia/v2-protocol'

/**
 * User permission rules and their project file (plan §3.4, spec S-03 R5–R8,
 * R12, R22; card R1.3). All file access goes through the injected `FsPort`
 * provided by the composition root — never the session-sandboxed instance.
 */

export const RuleDecisions = ['allow', 'ask', 'deny'] as const
export type RuleDecision = (typeof RuleDecisions)[number]

/** One user rule (R5). `match` omitted means "every call of this tool". */
export const UserRuleSchema = z.strictObject({
  tool: z.string(),
  match: z.string().optional(),
  decision: z.enum(RuleDecisions),
})
export type UserRule = z.infer<typeof UserRuleSchema>

/** The only rules-file version this build understands (R7, R22). */
export const RULES_FILE_VERSION = 1

const RulesFileSchema = z.strictObject({
  version: z.literal(RULES_FILE_VERSION),
  rules: z.array(UserRuleSchema),
})

/** Project rules file location, relative to the workspace root (R7). */
export const RULES_FILE_PATH = '.infinia/permissions.json'
/** The staging file `appendRule` writes before it replaces the rules file. */
export const RULES_FILE_TEMP = `${RULES_FILE_PATH}.tmp`

/**
 * S-03 R7/R12〔2026-12-13 补〕: the project rules of a session's own root, as
 * the session stack reads and extends them. `read` is synchronous and called
 * per tool call; `append` persists an `allow-always` rule (R12) and makes it
 * visible to the next `read`. The composition root owns the loading.
 */
export interface ProjectRulesSource {
  /** The rules of `workspaceRoot`; `null` (no bound project) is an empty table. */
  read(workspaceRoot: string | null): readonly UserRule[]
  /** Persists `rule` for `workspaceRoot` so a later `read` returns it. */
  append(workspaceRoot: string, rule: UserRule): Promise<void>
}

/**
 * Rule object produced by an `allow-always` decision (R12): the caller
 * persists it via `appendRule` and it takes effect immediately for the
 * session because the next `evaluate` already receives it in `rules`.
 */
export function allowAlwaysRule(tool: string, key: string): UserRule {
  return { tool, match: key.trim(), decision: 'allow' }
}

/** Extracts a string `code` property from an unknown thrown value. */
function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code: unknown = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

/**
 * Parses rules-file text (R22): invalid JSON, schema mismatch or a non-1
 * `version` all degrade to an empty table with a Logger warning — the session
 * is never blocked by a broken rules file.
 */
export function parseRulesFile(text: string, logger?: Logger): UserRule[] {
  let data: unknown
  try {
    data = JSON.parse(text) as unknown
  } catch (error) {
    logger?.warn('permissions.json is not valid JSON; treating as empty rules table', {
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
  const parsed = RulesFileSchema.safeParse(data)
  if (!parsed.success) {
    logger?.warn('permissions.json does not match the expected schema; treating as empty rules table', {
      issue: parsed.error.issues[0]?.message ?? 'schema mismatch',
    })
    return []
  }
  return parsed.data.rules
}

/**
 * Loads the project rules (R7): reads `<workspaceRoot>/.infinia/permissions.json`
 * through the injected FsPort. A missing file is an empty table (R22, no
 * warning); any other read failure degrades to an empty table with a warning.
 * Without a bound workspace nothing is read (R7).
 */
export async function loadRules(
  fs: FsPort,
  workspaceRoot: string | null,
  logger?: Logger,
): Promise<UserRule[]> {
  if (workspaceRoot === null) return []
  try {
    const result = await fs.readFile(workspaceRoot, RULES_FILE_PATH)
    return parseRulesFile(result.content, logger)
  } catch (error) {
    if (errorCode(error) === 'NOT_FOUND') return []
    logger?.warn('could not read permissions.json; treating as empty rules table', {
      code: errorCode(error) ?? 'UNKNOWN',
    })
    return []
  }
}

/**
 * Appends a rule to the project rules file (R12): loads the current table
 * (missing file → empty), pushes the rule at the end, writes the file back.
 * Returns the resulting rules list. Without a bound workspace this throws —
 * callers must not offer `allow-always` in that case (R14).
 *
 * Atomic (R12): the table is written to the temp file first and then moved
 * over the rules file with the port's `rename`, so a reader never sees a
 * half-written table and a crash leaves the old rules in place.
 */
export async function appendRule(
  fs: FsPort,
  workspaceRoot: string | null,
  rule: UserRule,
  logger?: Logger,
): Promise<UserRule[]> {
  if (workspaceRoot === null) {
    throw new Error('cannot persist a permission rule without a bound workspace root')
  }
  const rules = await loadRules(fs, workspaceRoot, logger)
  const updated = [...rules, rule]
  const file = `${JSON.stringify({ version: RULES_FILE_VERSION, rules: updated }, null, 2)}\n`
  await fs.writeFile(workspaceRoot, RULES_FILE_TEMP, file)
  await fs.rename(workspaceRoot, RULES_FILE_TEMP, RULES_FILE_PATH)
  return updated
}
