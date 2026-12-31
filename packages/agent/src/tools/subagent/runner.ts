import type { CostAmount, Effect } from '@infinia/v2-protocol'

import type { UsageSnapshot } from '../../context/usage.js'

/**
 * Subagent runner port (specs/subagents/SPEC.md §接口, card C15): the core
 * never spawns child sessions itself — a `task` call hands the work to this
 * injected port and the host (composition root) implements it over the
 * existing `SessionService`. Beyond the card's `run` seam, the port carries a
 * read-only catalog query: the tool needs registry facts (default read-only
 * set, name validation, dynamic capability, R2/R3/R7) it cannot reach any
 * other way without breaking the no-registry-in-context rule.
 */

/** One registry fact the tool consumes: model-visible name plus its effect. */
export interface SubagentToolInfo {
  name: string
  effect: Effect
}

/**
 * What one delegation asks the host to run. `prompt`/`tools`/`maxTurns` are
 * the card's model-derived fields; `parentSessionId` and `title` are host
 * consumption fields (child session inherits the parent's model and sandbox;
 * the title lands behind the `[task] ` prefix) and never appear in the
 * model-facing schema.
 */
export interface SubagentRunInput {
  /** Self-contained task text for the child session's single turn. */
  prompt: string
  /** Requested tool names (validated by the tool, re-checked by the host). */
  tools: readonly string[]
  /** Model-round budget of the child turn (1..10, default 3; R10). */
  maxTurns: number
  /** Parent session id: the host copies its model and sandbox onto the child. */
  parentSessionId: string
  /** Display title without the `[task] ` prefix; absent → derived from prompt. */
  title?: string
}

/**
 * The delegation outcome (R5/R6/R8): `ok` carries the child's final assistant
 * text (the tool composes the truncation marker and the `child session:` line),
 * its session id and the turn usage; failures carry one of the
 * `SUBAGENT_*` codes with an English developer message.
 * 〔2026-12-13 · S-10 R22〕`modelId` names the model the child billed against
 * when the parent pinned one (the child inherits it); the `task` tool rides
 * it onto `ToolContext.reportUsage` so a run's `run.usage` frames keep the
 * per-model attribution. Absent when the parent follows the default.
 * 〔2026-12-26 · R17〕`modelId` is now the child's EFFECTIVE model (its own
 * pin, else the service default) and `cost` is that model's price of the
 * child turn — `null` when the model has no price.
 */
export type SubagentRunResult =
  | { ok: true; text: string; sessionId: string; usage: UsageSnapshot; modelId?: string; cost?: CostAmount | null }
  | { ok: false; code: string; message: string }

/** The injected port (SPEC.md §接口): a catalog view plus the run seam. */
export interface SubagentRunner {
  /** Registry facts for defaults, name validation and the dynamic capability. */
  catalog(): readonly SubagentToolInfo[]
  /** Runs one foreground child turn; resolves with its final result. */
  run(input: SubagentRunInput, signal: AbortSignal): Promise<SubagentRunResult>
}

/**
 * Tools a child session must never see (R3): `task` would recurse and
 * `ask-user` would open a dialog — children run under the `never` approval
 * policy and must not interact with the user.
 */
export const SUBAGENT_FORBIDDEN_TOOLS = ['task', 'ask-user'] as const

function isForbidden(name: string): boolean {
  return (SUBAGENT_FORBIDDEN_TOOLS as readonly string[]).includes(name)
}

/**
 * R3 default set: every catalog `read`-effect name minus the forbidden list,
 * in catalog (dictionary) order.
 */
export function subagentDefaultToolNames(catalog: readonly SubagentToolInfo[]): string[] {
  return catalog
    .filter((info) => info.effect === 'read' && !isForbidden(info.name))
    .map((info) => info.name)
}

/**
 * R3/R8 validation shared by the tool and the host (R7, defense in depth):
 * the names that are unknown to the catalog or on the forbidden list, in
 * input order. Empty result = the request set is acceptable.
 */
export function subagentToolViolations(
  names: readonly string[],
  catalog: readonly SubagentToolInfo[],
): string[] {
  const known = new Set(catalog.map((info) => info.name))
  return names.filter((name) => !known.has(name) || isForbidden(name))
}
