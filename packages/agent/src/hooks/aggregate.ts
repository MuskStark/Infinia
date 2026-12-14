import type { HookDefinition, HookDecision, HookEvent, HookInput, HookRunResult } from '@infinia/v2-protocol'

import type { HooksPort } from './port.js'

/**
 * Pure hook decision logic (specs/hooks/SPEC.md R2–R5, card C16; R12/R16 card
 * C28): matcher resolution, the per-run contribution table (fail closed) and
 * the deny > ask > allow aggregation. No I/O here — the port is injected; this
 * module never spawns, reads files or parses config (the loader lives at the
 * composition root).
 */

/** Net decision of one event's full matching chain (R4). */
export interface HookEventOutcome {
  /** null = no hook made a decision (passthrough; pipeline unchanged). */
  decision: HookDecision | null
  /** Reason of the first deny, else the first ask, else undefined. */
  reason?: string
  /** Last `updatedInput` of the chain; PreToolUse only (stripped otherwise). */
  updatedInput?: Record<string, unknown>
}

/** Compiled-regex memo so per-call matching does not re-parse sources. */
const matcherCache = new Map<string, RegExp | null>()

/** Compiles a matcher source once; an invalid source (post-schema guard) never matches. */
function compileMatcher(source: string): RegExp | null {
  const cached = matcherCache.get(source)
  if (cached !== undefined) return cached
  let compiled: RegExp | null
  try {
    compiled = new RegExp(source)
  } catch {
    compiled = null
  }
  matcherCache.set(source, compiled)
  return compiled
}

/**
 * R2: the definitions running for one event occurrence — event equal,
 * enabled, and the matcher (regex source, partial match) hitting the match
 * target: the tool name for tool/permission events, the input text for
 * `UserPromptSubmit` (R12). Omitted or empty matcher matches everything.
 * Definition order is preserved (R4 aggregation depends on it).
 */
export function matchingHooks(
  definitions: readonly HookDefinition[],
  event: HookEvent,
  target: string,
): HookDefinition[] {
  const matched: HookDefinition[] = []
  for (const definition of definitions) {
    if (definition.event !== event) continue
    if (!definition.enabled) continue
    const source = definition.matcher ?? ''
    if (source !== '') {
      const pattern = compileMatcher(source)
      if (pattern === null || !pattern.test(target)) continue
    }
    matched.push(definition)
  }
  return matched
}

/**
 * R12/R13/R14: the definitions of one turn-level event. `UserPromptSubmit`
 * applies its matcher against the input text; `Stop` and `SessionStart`
 * ignore the matcher entirely — every enabled definition of the event runs.
 */
export function lifecycleHooks(
  definitions: readonly HookDefinition[],
  event: 'UserPromptSubmit' | 'Stop' | 'SessionStart',
  inputText?: string,
): HookDefinition[] {
  if (event === 'UserPromptSubmit') return matchingHooks(definitions, event, inputText ?? '')
  return definitions.filter((definition) => definition.event === event && definition.enabled)
}

/** R16 fast-path check: true only when at least one definition matches. */
export function hasLifecycleHooks(
  runtime: { definitions: readonly HookDefinition[] } | undefined,
  event: 'UserPromptSubmit' | 'Stop' | 'SessionStart',
  inputText?: string,
): boolean {
  if (runtime === undefined) return false
  return lifecycleHooks(runtime.definitions, event, inputText).length > 0
}

/** One hook run's contribution to the aggregation (specs/hooks/SPEC.md R3). */
export interface HookContribution {
  decision: HookDecision | null
  reason?: string
  updatedInput?: Record<string, unknown>
}

/**
 * R3, evaluated in order: timeout → failed ask; exit 2 → deny with the
 * stderr (fallback `hook <id> blocked`); any other non-zero/null exit →
 * failed ask; exit 0 without a parseable JSON object (including empty
 * stdout) → failed ask. Failures always contribute `ask` with reason
 * `hook <id> failed` — never a silent allow.
 */
export function hookContribution(hookId: string, result: HookRunResult): HookContribution {
  if (result.timedOut) return failed(hookId)
  if (result.exitCode === 2) {
    return { decision: 'deny', reason: result.stderr !== '' ? result.stderr : `hook ${hookId} blocked` }
  }
  if (result.exitCode !== 0) return failed(hookId)
  const output = result.output
  if (output === null) return failed(hookId)
  return {
    decision: output.decision ?? null,
    ...(output.reason !== undefined ? { reason: output.reason } : {}),
    ...(output.updatedInput !== undefined ? { updatedInput: output.updatedInput } : {}),
  }
}

function failed(hookId: string): HookContribution {
  return { decision: 'ask', reason: `hook ${hookId} failed` }
}

/** Base stdin payload shared by every hook of one event occurrence. */
export type HookInputBase = Omit<HookInput, 'hookId'>

/** Options of {@link runEventHooks}: matched definitions + port + context. */
export interface RunEventHooksOptions {
  /** Already matched & enabled definitions (call {@link matchingHooks} first). */
  definitions: readonly HookDefinition[]
  port: HooksPort
  /** Event context; `hookId` is filled in per definition. */
  input: HookInputBase
  /** Turn signal — aborting skips the hooks that have not started yet (R4). */
  signal: AbortSignal
}

/**
 * R4: run the chain sequentially in definition order, collect contributions,
 * aggregate deny > ask > allow; the first deny (then the first ask) supplies
 * the reason; the last `updatedInput` wins — and is stripped outright on the
 * events that ignore it (R3.5/R16: only PreToolUse, UserPromptSubmit and
 * SessionStart honour it). An already-aborted signal skips the chain; a port
 * rejection counts that hook as failed (ask).
 */
export async function runEventHooks(options: RunEventHooksOptions): Promise<HookEventOutcome> {
  const outcome: HookEventOutcome = { decision: null }
  const event = options.input.event
  const allowUpdatedInput = event === 'PreToolUse' || event === 'UserPromptSubmit' || event === 'SessionStart'
  for (const definition of options.definitions) {
    if (options.signal.aborted) break
    const input: HookInput = { ...options.input, hookId: definition.id }
    let result: HookRunResult
    try {
      result = await options.port.run(definition, input, options.signal)
    } catch {
      result = { hookId: definition.id, exitCode: null, timedOut: false, output: null, stderr: '' }
    }
    const contribution = hookContribution(definition.id, result)
    applyContribution(outcome, contribution, allowUpdatedInput)
  }
  return outcome
}

/**
 * Severity-ordered merge into the running outcome. The first deny's reason
 * sticks; the first ask's reason sticks only while no deny has landed; allow
 * never overwrites a stricter decision. A decision switch without a reason
 * clears the previous one — a reason must never be attributed to a decision
 * it did not accompany.
 */
function applyContribution(outcome: HookEventOutcome, contribution: HookContribution, allowUpdatedInput: boolean): void {
  if (contribution.decision === 'deny') {
    if (outcome.decision !== 'deny') {
      outcome.decision = 'deny'
      setReason(outcome, contribution.reason)
    }
  } else if (contribution.decision === 'ask') {
    if (outcome.decision === null || outcome.decision === 'allow') {
      outcome.decision = 'ask'
      setReason(outcome, contribution.reason)
    }
  } else if (contribution.decision === 'allow') {
    if (outcome.decision === null) {
      outcome.decision = 'allow'
      setReason(outcome, contribution.reason)
    }
  }
  if (allowUpdatedInput && contribution.updatedInput !== undefined) {
    outcome.updatedInput = contribution.updatedInput
  }
}

/** `exactOptionalPropertyTypes`: a missing reason clears, never assigns undefined. */
function setReason(outcome: HookEventOutcome, reason: string | undefined): void {
  if (reason === undefined) {
    delete outcome.reason
  } else {
    outcome.reason = reason
  }
}
