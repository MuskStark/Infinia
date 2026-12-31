import type { SessionMode } from '@infinia/v2-protocol'

import { evaluate, evaluateCommand, PLAN_MODE_DENIED_MESSAGE, planDenialOf } from '../../permission/index.js'
import type { ApprovalPolicy, Capability, Sandbox, UserRule, Verdict } from '../../permission/index.js'
import { formatSchemaIssues, normalizeToolInput } from './normalize.js'
import type { Tool } from '../types.js'

// S-03 R23: the plan gate's verdict predicate and its fixed denial message
// flow through here so the runner keeps one import line (runner.ts is at the
// 500-line gate).
export { PLAN_MODE_DENIED_MESSAGE, planDenialOf }

/**
 * Runner execute-step helpers (card C9 step 0): the input-validation +
 * normalization step and the capability/permission decision helpers of the
 * R1.7 pipeline, extracted from `tools/runner.ts` as pure functions with
 * explicit parameters. Pure move — no frames, no publication, no state: the
 * runner keeps the pipeline, the events and the frame spelling, and imports
 * these steps in the same order as before.
 */

/** The runner's error codes (S-02 R4/R6/R7/R11/R12, R23〔2026-12-04 补〕; naming is an S-02 decision). */
export const TOOL_ERROR_CODES = {
  permissionDenied: 'PERMISSION_DENIED',
  toolNotFound: 'TOOL_NOT_FOUND',
  invalidInput: 'INVALID_INPUT',
  invalidArgumentsJson: 'INVALID_ARGUMENTS_JSON',
  cancelled: 'CANCELLED',
  toolCrashed: 'TOOL_CRASHED',
  /** R23〔2026-12-04 补〕: a declared `timeoutMs` elapsed before the tool settled. */
  toolTimeout: 'TOOL_TIMEOUT',
} as const

/** `{code,message}` shape shared with `ToolResult` errors (S-02 R13). */
export interface ToolStepError {
  code: string
  message: string
}

/** Outcome of the R4 validation step (normalize → strict parse → capability). */
export type ValidatedToolInput =
  | { ok: true; input: unknown; capability: Capability }
  | { ok: false; error: ToolStepError }

/**
 * R4 step 1 (SPEC.md R17–R19): normalize the argument text, run the strict
 * schema parse, and compute the call's capability (SPEC.md R21). Fixable
 * mistakes (BOM, dropped brace, "30000" for a number, an aliased field name)
 * are repaired; the permission decision and the created frame see the
 * normalized input. Failure errors carry the runner's codes verbatim:
 * `INVALID_ARGUMENTS_JSON` for unparsable text (message previews the first
 * 120 characters) and `INVALID_INPUT` for a schema rejection.
 */
export function validateToolInput(tool: Tool<unknown>, argumentsText: string): ValidatedToolInput {
  const normalized = normalizeToolInput(argumentsText, tool.inputSchema, tool.aliases)
  if (normalized.unparsablePreview !== undefined) {
    return {
      ok: false,
      error: {
        code: TOOL_ERROR_CODES.invalidArgumentsJson,
        message: `arguments are not valid JSON: ${normalized.unparsablePreview}`,
      },
    }
  }
  const checked = tool.inputSchema.safeParse(normalized.input)
  if (!checked.success) {
    return {
      ok: false,
      error: {
        code: TOOL_ERROR_CODES.invalidInput,
        message: `invalid input: ${formatSchemaIssues(checked.error.issues)}`,
      },
    }
  }
  return {
    ok: true,
    input: checked.data,
    // R21 (SPEC.md): capabilityOf computes the call's capability from the
    // validated input; the static declaration stays the fallback/catalog value.
    capability: tool.capabilityOf?.(checked.data) ?? tool.capability,
  }
}

/** Input of the R4 steps-2/3 synchronous permission decision (S-03 §接口). */
export interface PermissionDecisionInput {
  /** Tool name (exact match against user rules, S-03 R6). */
  tool: string
  /** The call's capability (dynamic when `capabilityOf` is declared, R21). */
  capability: Capability
  /** Decision key: full command string, normalized path, or `target` (S-03 R8/R13). */
  key: string
  /** Current session sandbox level (S-03 R2). */
  sandbox: Sandbox
  /** Current session approval policy (S-03 R2). */
  policy: ApprovalPolicy
  /** User rules loaded from the project rules file (S-03 R2, R7). */
  rules: readonly UserRule[]
  /** Session mode (S-03 R23): `'plan'` denies write/execute before R1. */
  mode?: SessionMode
  /**
   * R26〔2026-12-30 补 · 安全审查〕: the call runs on an unattended turn
   * (specs/turn R42 补); non-read allows raise to ask. Absent → unchanged.
   */
  unattended?: boolean
  /** `'command'` (the tool's `decisionKey`): composite keys take the S-03 R9 two-step flow. */
  decisionKey?: 'command'
}

/**
 * R4 steps 2/3: the synchronous verdict; an `ask` verdict is handed to the
 * broker by the caller, `deny` ends the call before any `running` frame.
 */
export function decidePermission(input: PermissionDecisionInput): Verdict {
  // S-03 R9: a command key is judged whole first, then per subcommand.
  return input.decisionKey === 'command' ? evaluateCommand(input) : evaluate(input)
}

/** The `PERMISSION_DENIED` developer message of a denied call (S-02 E5/E6). */
export function permissionDeniedMessage(
  toolName: string,
  capability: Capability,
  sandbox: Sandbox,
  suffix: string,
): string {
  return `permission denied for tool "${toolName}": ${capability.effect}/${capability.scope} is not permitted under the ${sandbox} sandbox${suffix}`
}

/**
 * Suffix for a broker-settled denial, from the resolution's provenance
 (`by`, S-07 R17): a timeout or a turn-cancel reads differently from a
 * plain user denial, which takes no suffix. 〔2026-12-04 补 · card C34〕 a
 * hook denial takes no suffix here either — its own reason suffix preempts
 * (the runner prefers `denySuffix`).
 */
export function brokerDenialSuffix(by: 'user' | 'timeout' | 'cancel' | 'hook'): string {
  if (by === 'timeout') return ' (approval timed out)'
  if (by === 'cancel') return ' (turn cancelled while awaiting approval)'
  return ''
}
