import { hasMatchingHooks } from '../hooks/index.js'
import type { HooksRuntime } from '../hooks/index.js'
import type { ApprovalPolicy, Sandbox, UserRule } from '../permission/index.js'
import { decidePermission, validateToolInput } from '../tools/index.js'
import type { ToolRegistry } from '../tools/index.js'
import type { TurnToolCall } from '../turn/tool-runner.js'

/**
 * The R38 production judge (specs/turn/SPEC.md「R38/R39 生产接线」(a), card
 * C26): the session wiring's answer to the `judgeParallel` seam. Every fact
 * it consults is runner-side (the machine never sees them), and every one is
 * re-read PER CALL so a session PATCH (sandbox, policy) or a rules change
 * takes effect on the next call, exactly like the execution pipeline:
 *
 * 1. the tool exists in the registry;
 * 2. no PreToolUse hook matches this tool (C16: a hook may rewrite the
 *    input — a parallel execution would run against stale input);
 * 3. the SAME validation step the execution path runs succeeds, giving the
 *    judged capability (static or `capabilityOf`, S-02 R21);
 * 4. the tool declares `concurrentSafe` for this input (S-02);
 * 5. the judged capability is non-mutating (`read`/`network`) (R38 (b));
 * 6. the S-03 synchronous decision (`decidePermission`, the runner's own
 *    helper) is a plain `allow` under the current sandbox/policy/rules —
 *    no ask, no deny (R38 (c)).
 *
 * Any miss → `false`, which is exactly the R38 default branch (serial,
 * field-for-field the pre-R38 behaviour).
 */

/** The live session reads the judge needs, resolved lazily per call. */
export interface ParallelJudgeDeps {
  registry: ToolRegistry
  /** Hook runtime (specs/hooks/SPEC.md, card C16); `undefined` → no gate. */
  hooks: HooksRuntime | undefined
  sandbox(): Sandbox
  policy(): ApprovalPolicy
  rules(): readonly UserRule[]
  /**
   * R26〔2026-12-30 补 · 安全审查〕: live read of whether the ACTIVE turn is
   * unattended (specs/turn R42 补) — the same fact the execution pipeline
   * judges with, so a wake turn's network call (ask) stays serial.
   */
  unattended(): boolean
}

/** Builds the `judgeParallel` implementation for one session runtime. */
export function createParallelJudge(deps: ParallelJudgeDeps): (call: TurnToolCall) => boolean {
  return (call: TurnToolCall): boolean => {
    const tool = deps.registry.get(call.name)
    if (tool === undefined) return false
    if (hasMatchingHooks(deps.hooks, 'PreToolUse', tool.name)) return false
    const validated = validateToolInput(tool, JSON.stringify(call.arguments))
    if (!validated.ok) return false
    if (tool.concurrentSafe?.(validated.input) !== true) return false
    const capability = validated.capability
    if (capability.effect !== 'read' && capability.effect !== 'network') return false
    const target = tool.target?.(validated.input) ?? tool.name
    return (
      decidePermission({
        tool: tool.name,
        capability,
        key: target,
        sandbox: deps.sandbox(),
        policy: deps.policy(),
        rules: deps.rules(),
        unattended: deps.unattended(),
        ...(tool.decisionKey === undefined ? {} : { decisionKey: tool.decisionKey }),
      }) === 'allow'
    )
  }
}
