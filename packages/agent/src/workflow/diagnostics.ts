/**
 * Workflow diagnostics (S-10 §编译, card R2.8a): the closed code catalogue of
 * the workflow compiler plus the run-start input codes. Messages are English
 * developer text; user-facing wording lives in the frontend i18n layer.
 */

/** Compile-time diagnostics (S-10 §编译 code list). */
export const WORKFLOW_DIAGNOSTIC_CODES = [
  'NO_START',
  'MULTI_START',
  'DUPLICATE_ID',
  'UNKNOWN_NODE',
  'EDGE_ON_NOTE',
  'BAD_PORT',
  'CYCLE',
  'UNKNOWN_TOOL',
  'UNKNOWN_PARAM',
  'MISSING_PARAM',
  'UNKNOWN_INPUT_FIELD',
  'BAD_FIELD',
  'TEMPLATE_SYNTAX',
  'DANGLING_REF',
  'FORWARD_REF',
  'TYPE_MISMATCH',
  'BAD_EXPR',
  'BAD_LLM',
  'BAD_ONFAILURE',
  'WORKFLOW_TOOL',
  'UNREACHABLE_NODE',
  // S-10 R30〔2026-12-29 补 · 安全审查〕: the graph size cap — the schema
  // rejects oversized graphs with a 400, so this diagnostic answers the
  // stored graphs that predate the cap (the analysis short-circuits there).
  'GRAPH_TOO_LARGE',
  // Run-start input validation (S-10: `INPUT_REQUIRED`/`INPUT_TYPE` 专用于
  // 运行启动时的输入校验, node `"start"`, param = field id).
  'INPUT_REQUIRED',
  'INPUT_TYPE',
] as const

export type WorkflowDiagnosticCode = (typeof WORKFLOW_DIAGNOSTIC_CODES)[number]

/**
 * One entry of `UNPROCESSABLE_WORKFLOW_INVALID`'s `details.errors[]`
 * (S-10 §编译: `{code, node?/edge?/tool?/param?, message?}`). `edge` is the
 * index of the offending edge in `graph.edges`; `param` is the offending
 * params key, expression side or input field id.
 */
export interface WorkflowDiagnostic {
  code: WorkflowDiagnosticCode
  node?: string
  edge?: number
  tool?: string
  param?: string
  message: string
}

/** Result of `validateWorkflow`: an empty `errors` array means the graph is valid. */
export interface WorkflowValidationResult {
  errors: WorkflowDiagnostic[]
}

/**
 * Optional location fields attached to a diagnostic. The `| undefined`
 * unions (with `exactOptionalPropertyTypes`) let callers pass possibly-
 * undefined lookups directly; `workflowDiagnostic` drops them.
 */
export interface DiagnosticFields {
  node?: string | undefined
  edge?: number | undefined
  tool?: string | undefined
  param?: string | undefined
}

/**
 * Builds a diagnostic. Fields are only set when defined so
 * `exactOptionalPropertyTypes` never sees an explicit `undefined`.
 */
export function workflowDiagnostic(
  code: WorkflowDiagnosticCode,
  message: string,
  fields: DiagnosticFields = {},
): WorkflowDiagnostic {
  const diagnostic: WorkflowDiagnostic = { code, message }
  if (fields.node !== undefined) diagnostic.node = fields.node
  if (fields.edge !== undefined) diagnostic.edge = fields.edge
  if (fields.tool !== undefined) diagnostic.tool = fields.tool
  if (fields.param !== undefined) diagnostic.param = fields.param
  return diagnostic
}
