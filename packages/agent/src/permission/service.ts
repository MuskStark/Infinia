import type { Effect, SessionMode } from '@infinia/v2-protocol'

import type { RuleDecision, UserRule } from './rules.js'

/**
 * Synchronous permission decision (plan §3.4, spec S-03 R1–R6, card R1.3).
 * Pure function — no I/O, no events: an `ask` verdict is handed to
 * `PermissionBrokerService` (`./broker.js`) by the caller.
 */

/** Session sandbox level (S-15 Session setting). */
export type Sandbox = 'read-only' | 'workspace-write' | 'full-access'
/** Session approval policy (S-15 Session setting). */
export type ApprovalPolicy = 'on-request' | 'never'
/** Tool capability scope (S-02 static declaration). */
export type Scope = 'workspace' | 'outside' | 'system'
/** Static tool capability declaration (plan §3.5). */
export interface Capability {
  effect: Effect
  scope: Scope
}
/** The three-value verdict of the synchronous decision. */
export type Verdict = RuleDecision

/**
 * R23〔2026-12-04 补〕: the fixed `PERMISSION_DENIED` message of a plan-gate
 * denial — the model is told to present its plan with `exit-plan-mode`.
 */
export const PLAN_MODE_DENIED_MESSAGE =
  'plan mode: only read-only tools are allowed; present the plan with exit-plan-mode'

/**
 * R23: the single exempt tool — the write-effect `exit-plan-mode` must stay
 * reachable inside plan mode or there would be no way back out through tools.
 */
const PLAN_MODE_EXEMPT_TOOLS: readonly string[] = ['exit-plan-mode']

/**
 * R23 predicate: whether this call hits the plan-mode tightening gate. Shared
 * by `evaluate` (verdict) and the runner (denial message provenance), so the
 * gate and its message never drift apart.
 */
export function planDenialOf(input: {
  tool: string
  capability: Capability
  mode?: SessionMode | undefined
}): boolean {
  return (
    input.mode === 'plan' &&
    (input.capability.effect === 'write' || input.capability.effect === 'execute') &&
    !PLAN_MODE_EXEMPT_TOOLS.includes(input.tool)
  )
}

/** Input of `evaluate` — the exact shape from spec S-03 §接口. */
export interface EvaluateInput {
  /** Tool name (exact match against user rules, R6). */
  tool: string
  /** Static capability declared by the tool (R2). */
  capability: Capability
  /** Decision key: full command string, normalized path, or `target` (R8/R13). */
  key: string
  /** Current session sandbox level (R2). */
  sandbox: Sandbox
  /** Current session approval policy (R2). */
  policy: ApprovalPolicy
  /** User rules loaded from the project rules file (R2, R7). */
  rules: readonly UserRule[]
  /**
   * R23〔2026-12-04 补〕: the session's interaction mode (S-04 R25). `plan`
   * denies every write/execute call before rules, table, policy and hooks
   * (plan tightens, never loosens); absent/`default` → plain R1.
   */
  mode?: SessionMode | undefined
  /**
   * R26〔2026-12-30 补 · 安全审查, specs/turn R42 补〕: the call runs on an
   * unattended turn (started with no user input — the background-task
   * completion wake). Every non-read effect whose R1 verdict is `allow`
   * (table OR user rule) raises to `ask`; `deny` stays deny; the raised ask
   * then maps through the policy as usual (`never` → deny). Absent (a typed
   * user turn) → field-for-field unchanged behaviour.
   */
  unattended?: boolean | undefined
}

/**
 * R3 decision table: 7 rows x 3 sandboxes = 21 cells. `system` scope is not a
 * column — R4 maps it onto the row's `outside` verdicts before the lookup.
 */
const TABLE: Record<Effect, Record<'workspace' | 'outside', Record<Sandbox, Verdict>>> = {
  read: {
    workspace: { 'read-only': 'allow', 'workspace-write': 'allow', 'full-access': 'allow' },
    outside: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
  write: {
    workspace: { 'read-only': 'deny', 'workspace-write': 'allow', 'full-access': 'allow' },
    outside: { 'read-only': 'deny', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
  execute: {
    workspace: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
    outside: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'ask' },
  },
  network: {
    // R4: network's scope does not participate; both columns carry the row.
    workspace: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
    outside: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
}

/** R4: `read`/`write`/`execute` treat `system` as `outside`; network ignores scope. */
function effectiveScope(capability: Capability): 'workspace' | 'outside' {
  if (capability.effect === 'network') return 'workspace'
  return capability.scope === 'workspace' ? 'workspace' : 'outside'
}

function tableVerdict(capability: Capability, sandbox: Sandbox): Verdict {
  return TABLE[capability.effect][effectiveScope(capability)][sandbox]
}

/**
 * R1 step 1 + R5/R6: first user rule whose `tool` matches exactly and whose
 * `match` (trim-trimmed exact string equality) hits the decision key. `match`
 * omitted matches every call of the tool. `undefined` when no rule hits.
 */
export function firstRuleDecision(
  rules: readonly UserRule[],
  tool: string,
  key: string,
): RuleDecision | undefined {
  for (const rule of rules) {
    if (rule.tool !== tool) continue
    if (rule.match !== undefined && rule.match.trim() !== key.trim()) continue
    return rule.decision
  }
  return undefined
}

/** R1 step 3 / R11: an `ask` under policy `never` collapses to `deny`; allow/deny pass through. */
export function applyPolicy(verdict: Verdict, policy: ApprovalPolicy): Verdict {
  return verdict === 'ask' && policy === 'never' ? 'deny' : verdict
}

/**
 * R26〔2026-12-30 补 · 安全审查〕unattended tightening (specs/turn R42 补): on
 * a turn started with no user input, a non-read call whose R1 verdict is
 * `allow` — from the sandbox table OR a user rule — cannot take effect
 * silently: it raises to `ask` (the broker fails closed after the deadline;
 * under policy `never` the ask maps to deny). `deny` stays deny — tightening,
 * never loosening. `read` effects keep the session's own decision. Shared by
 * `evaluate` and `evaluateCommand` (the R9 whole-string rule hit included) so
 * the gate and its callers never drift apart.
 */
export function applyUnattended(verdict: Verdict, input: EvaluateInput): Verdict {
  return input.unattended === true && input.capability.effect !== 'read' && verdict === 'allow' ? 'ask' : verdict
}

/**
 * Synchronous decision for one tool call (S-03 §接口): the R23 plan gate
 * first (a plan session denies write/execute before anything else can loosen
 * the verdict), then user rules first match, otherwise the R3 capability
 * table; an `ask` is then mapped by the policy (`on-request` keeps ask →
 * broker; `never` → deny). Pure — emits nothing.
 */
export function evaluate(input: EvaluateInput): Verdict {
  if (planDenialOf(input)) return 'deny'
  const ruleVerdict = firstRuleDecision(input.rules, input.tool, input.key)
  const verdict = ruleVerdict ?? tableVerdict(input.capability, input.sandbox)
  // R26〔2026-12-30 补 · 安全审查〕: the unattended gate sits before the
  // policy mapping so `never` collapses the raised ask straight to deny.
  return applyPolicy(applyUnattended(verdict, input), input.policy)
}
