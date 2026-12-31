import { applyPolicy, applyUnattended, evaluate, firstRuleDecision, planDenialOf } from './service.js'
import type { EvaluateInput, Verdict } from './service.js'

/**
 * Composite command decisions (plan §3.4, spec S-03 R8–R10; card R1.3).
 * A command-execution tool's decision key is the full command string (R8).
 * Composite commands (containing `&&`, `;` or `|`) are judged in two steps
 * (R9): the whole string is matched against the rules first; when no rule
 * hits, the string is split and each subcommand runs the full R1 flow, with
 * the strictest verdict winning (`deny > ask > allow`). Quoting is not
 * normalized and subcommands keep their original inner text (R10).
 */

const COMPOSITE_PATTERN = /&&|;|\|/

/** True when the command string contains any composite separator (R9). */
export function isCompositeCommand(command: string): boolean {
  return COMPOSITE_PATTERN.test(command)
}

/**
 * Splits a command into subcommands on `&&`, `;` and `|` (R9): segments are
 * trimmed and empty ones dropped. An empty result means the whole string is
 * treated as a single command.
 */
export function splitCommand(command: string): string[] {
  return command
    .split(COMPOSITE_PATTERN)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
}

const STRICTNESS: Record<Verdict, number> = { allow: 0, ask: 1, deny: 2 }

function stricter(a: Verdict, b: Verdict): Verdict {
  return STRICTNESS[a] >= STRICTNESS[b] ? a : b
}

/**
 * Decision for a command-execution tool call (R9): an exact whole-string rule
 * hit wins before splitting; otherwise the strictest per-subcommand verdict
 * (each subcommand runs the full R1 flow — subcommand-level rule match, table,
 * policy mapping) decides. A string that splits into no non-empty segments is
 * judged as a single command.
 */
export function evaluateCommand(input: EvaluateInput): Verdict {
  // R23: a plan session denies write and execute before any rule can loosen it.
  if (planDenialOf(input)) return 'deny'
  const wholeString = firstRuleDecision(input.rules, input.tool, input.key)
  // R26〔2026-12-30 补 · 安全审查〕: the whole-string hit passes the same
  // unattended gate as `evaluate` — a rule allow on an unattended turn asks.
  if (wholeString !== undefined) return applyPolicy(applyUnattended(wholeString, input), input.policy)
  const subcommands = splitCommand(input.key)
  // No non-empty segments → single command through the full R1 flow (whose
  // `evaluate` already applies the R26 gate); otherwise the strictest
  // per-subcommand verdict (each subcommand's `evaluate` applies it too).
  if (subcommands.length === 0) return evaluate(input)
  let strictest: Verdict = 'allow'
  for (const subcommand of subcommands) {
    strictest = stricter(strictest, evaluate({ ...input, key: subcommand }))
  }
  return strictest
}
