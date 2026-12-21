import { WORKFLOW_GRAPH_KIND, WorkflowGraphFieldDefSchema } from '@infinia/v2-protocol'

import type { JsonValue, WorkflowGraphConditionOp, WorkflowGraphFieldDef } from '@infinia/v2-protocol'
import type { WorkflowDiagnostic } from './diagnostics.js'
import { workflowDiagnostic } from './diagnostics.js'

/**
 * Workflow domain model (S-10, card R2.8a): the pure data types shared by the
 * template engine, the validator, the compiler and the executor that a later
 * card will add. Everything here is I/O-free; the engine consumes a compiled
 * plan, it never reads the raw graph again.
 */

/** Default step wall-clock limit (S-10 执行语义: `timeoutMs` 缺省 120000). */
export const DEFAULT_STEP_TIMEOUT_MS = 120000

/**
 * The slice of a tool catalogue entry the compiler needs (structurally a
 * subset of `CatalogEntry` from the tool registry, S-02): the JSON Schema the
 * tool declares for its input. Providing the catalogue turns on the
 * `UNKNOWN_TOOL`/`UNKNOWN_PARAM`/`MISSING_PARAM`/`TYPE_MISMATCH` checks.
 */
export interface ToolSchemaInfo {
  name: string
  parameters: Record<string, JsonValue>
}

/** One template reference: `{{input.<field>}}` or `{{nodes.<id>.output…}}`. */
export type TemplateRef =
  | { root: 'input'; field: string }
  | { root: 'nodes'; node: string; path: string[] }

/** Runtime lookup the template engine renders against (S-10 §参数模板语法). */
export interface TemplateContext {
  input: Record<string, JsonValue>
  /** Node id → that node's `output` value (present only once completed). */
  nodes: Record<string, JsonValue>
}

export type TemplateRenderResult =
  | { ok: true; value: JsonValue }
  | { ok: false; code: 'TEMPLATE_SYNTAX' | 'TEMPLATE_UNRESOLVED'; message: string }

export type TemplateCollectResult =
  | { ok: true; refs: TemplateRef[] }
  | { ok: false; error: { code: 'TEMPLATE_SYNTAX'; message: string; at: string } }

/** Segments of one parsed template string, in order. */
export type TemplateSegment =
  | { kind: 'text'; text: string }
  | { kind: 'ref'; ref: TemplateRef }

export type TemplateParseResult =
  | { ok: true; segments: TemplateSegment[] }
  | { ok: false; message: string }

/** Port names on plan edges; `error` is the implicit `goto` edge (S-10 R3). */
export type PlanPort = 'out' | 'then' | 'else' | 'error'

/** One incoming edge of a plan step: who activates it and through which port. */
export interface PlanEdge {
  from: string
  fromPort: PlanPort
}

/** Normalized failure strategy: the graph's `onFailure` with the default filled in. */
export type PlanOnFailure = 'stop' | 'continue' | { goto: string }

/** Condition expression carried onto the plan for the truth-table evaluator. */
export interface ConditionPlanExpr {
  left: string
  op: WorkflowGraphConditionOp
  right?: string
}

/**
 * One executable step of the compiled plan (S-10 §编译:
 * `{stepId, kind, tool?, deps, timeoutMs, onFailure}` plus the branch/join
 * data the engine needs). `deps` lists direct predecessor *steps* (start is
 * not a step — its activation arrives through the `incoming` edges); `deps`
 * and `incoming` are what "ready = one active edge, all active sources
 * completed" (R9) is computed from. Arrays are deterministic: edge-array
 * order for `incoming`/targets, node-array order for the step sequence.
 */
export interface CompiledStep {
  stepId: string
  kind: 'tool' | 'condition' | 'llm'
  /** Direct predecessor step ids (goto recovery sources included; start excluded). */
  deps: string[]
  /** Every incoming edge, explicit ones first then implicit `goto` error edges. */
  incoming: PlanEdge[]
  /** `timeoutMs` from the node, else `DEFAULT_STEP_TIMEOUT_MS`. */
  timeoutMs: number
  /** Normalized failure strategy (S-10 §失败策略). */
  onFailure: PlanOnFailure
  /** `kind: "tool"` only. */
  tool?: string
  /** `kind: "tool"` only: raw params, templates still unresolved. Absent keys mean `{}`. */
  params?: JsonValue
  /** `kind: "llm"` only (R26): raw prompt template, unresolved. */
  prompt?: string
  /** `kind: "llm"` only (R26): optional system template, unresolved. */
  system?: string
  /** `kind: "llm"` only (R26): sampling temperature 0–2. */
  temperature?: number
  /** `kind: "llm"` only (R26): JSON object schema the answer's `data` must satisfy. */
  responseSchema?: JsonValue
  /** `kind: "condition"` only. */
  expr?: ConditionPlanExpr
  /** `kind: "condition"` only: outgoing `then`/`else` targets in edge order. */
  thenTargets?: string[]
  elseTargets?: string[]
}

/** The compiler product (S-10 概念 步骤计划): pure data, persisted with the run. */
export interface CompiledPlan {
  steps: CompiledStep[]
}

export type CompileResult =
  | { ok: true; plan: CompiledPlan }
  | { ok: false; errors: WorkflowDiagnostic[] }

/** The strict envelope `parseWorkflowDocument` returns on success. */
export interface WorkflowDocumentEnvelope {
  kind: 'infinia-workflow'
  specVersion: 1
  name: string
  exportedAt?: string
  graph: JsonValue
}

/**
 * Document import decision (S-10 §文档格式, R18). Three envelope questions —
 * is it JSON, does the kind match, is the specVersion supported — plus one
 * shape catch-all for a JSON value that is not an envelope at all. Wire codes
 * (422 `UNPROCESSABLE_WORKFLOW_INVALID`) are the callers' concern.
 */
export type WorkflowDocumentParseResult =
  | { ok: true; document: WorkflowDocumentEnvelope }
  | { ok: false; reason: 'not-json' | 'bad-kind' | 'bad-spec-version' | 'bad-shape'; message: string }

/** One edge entry read back from an unvalidated graph. `data` is null when unreadable. */
export interface RawEdgeEntry {
  readonly index: number
  readonly data: Record<string, unknown> | null
}

/** One node entry read back from an unvalidated graph. `data` is null when unreadable. */
export interface RawNodeEntry {
  readonly index: number
  readonly data: Record<string, unknown> | null
}

export interface RawGraph {
  readonly nodes: readonly RawNodeEntry[]
  readonly edges: readonly RawEdgeEntry[]
}

/** A node entry that passed the id pass of `analyzeGraph`. */
export interface KnownNode {
  readonly index: number
  readonly id: string
  readonly data: Record<string, unknown>
}

/** An explicit edge whose endpoints exist and touch no note. */
export interface ValidEdge {
  readonly index: number
  readonly from: string
  readonly to: string
  readonly fromPort: 'out' | 'then' | 'else'
}

/** The implicit error edge an `onFailure:{goto}` creates (S-10 R3). */
export interface GotoEdge {
  readonly from: string
  readonly to: string
}

/** The node's `type` field, or `''` when it is not a readable string. */
export function knownNodeType(node: KnownNode): string {
  return typeof node.data.type === 'string' ? node.data.type : ''
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Narrows a plain object read back from parsed JSON to a JSON-value record
 * (the values came from `JSON.parse`, so the cast is sound).
 */
export function asJsonObject(value: unknown): Record<string, JsonValue> | null {
  return isPlainObject(value) ? (value as Record<string, JsonValue>) : null
}

/**
 * Lenient structural read of a `Workflow.graph` value (S-10 R1: missing
 * fields or wrong types surface as compile diagnostics, so this never
 * throws). Entries that are not plain objects are kept with `data: null` so
 * validation can flag them; extra top-level keys are ignored here — the Zod
 * schema, not the compiler, guards the wire shape.
 */
export function readRawGraph(graph: unknown): RawGraph | null {
  if (!isPlainObject(graph)) return null
  const { nodes, edges } = graph
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return null
  return {
    nodes: nodes.map((data, index) => ({
      index,
      data: isPlainObject(data) ? data : null,
    })),
    edges: edges.map((data, index) => ({
      index,
      data: isPlainObject(data) ? data : null,
    })),
  }
}

/**
 * Parses an exported `.ipk` document (S-10 §文档格式). Only the envelope is
 * decided here; graph validation is `validateWorkflow`'s job and tool
 * existence needs the engine's tool directory, so both stay out.
 */
export function parseWorkflowDocument(text: string): WorkflowDocumentParseResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not-json', message: 'document is not valid JSON' }
  }
  if (!isPlainObject(value)) {
    return { ok: false, reason: 'bad-shape', message: 'document must be a JSON object' }
  }
  if (value.kind !== WORKFLOW_GRAPH_KIND) {
    return { ok: false, reason: 'bad-kind', message: `document kind must be "${WORKFLOW_GRAPH_KIND}"` }
  }
  if (value.specVersion !== 1) {
    return { ok: false, reason: 'bad-spec-version', message: 'only specVersion 1 is supported' }
  }
  const { name, exportedAt, graph } = value
  if (typeof name !== 'string') {
    return { ok: false, reason: 'bad-shape', message: 'document.name must be a string' }
  }
  if (exportedAt !== undefined && typeof exportedAt !== 'string') {
    return { ok: false, reason: 'bad-shape', message: 'document.exportedAt must be a string' }
  }
  if (!('graph' in value)) {
    return { ok: false, reason: 'bad-shape', message: 'document.graph is required' }
  }
  const document: WorkflowDocumentEnvelope = {
    kind: 'infinia-workflow',
    specVersion: 1,
    name,
    graph: graph as JsonValue,
  }
  if (typeof exportedAt === 'string') document.exportedAt = exportedAt
  return { ok: true, document }
}

/** Does a provided run-input value match the field's declared type? */
function inputValueMatchesType(field: WorkflowGraphFieldDef, value: unknown): boolean {
  switch (field.type) {
    case 'string':
    case 'text':
    case 'file':
    case 'directory':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'choice':
      return typeof value === 'string' && (field.options?.some((o) => o.value === value) ?? false)
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isPlainObject(value)
  }
}

/**
 * Run-start input validation (S-10: `INPUT_REQUIRED`/`INPUT_TYPE` 专用于运行
 * 启动时的输入校验; `details.errors[].node` is `"start"`, `param` the field
 * id). Missing keys only fail when the field is `required`; undeclared extra
 * keys in the provided input are not diagnosed (S-15 leaves the body open).
 */
export function validateRunInput(
  fields: readonly WorkflowGraphFieldDef[],
  input: unknown,
): WorkflowDiagnostic[] {
  const errors: WorkflowDiagnostic[] = []
  const record = isPlainObject(input) ? input : {}
  for (const field of fields) {
    const value = record[field.id]
    if (value === undefined) {
      if (field.required === true) {
        errors.push(
          workflowDiagnostic('INPUT_REQUIRED', `input field "${field.id}" is required`, {
            node: 'start',
            param: field.id,
          }),
        )
      }
      continue
    }
    if (!inputValueMatchesType(field, value)) {
      errors.push(
        workflowDiagnostic('INPUT_TYPE', `input field "${field.id}" does not match its declared type`, {
          node: 'start',
          param: field.id,
        }),
      )
    }
  }
  return errors
}

/** The `start` node's field definitions of a (validated) graph. */
export function startFieldDefs(graph: unknown): WorkflowGraphFieldDef[] {
  const raw = readRawGraph(graph)
  if (raw === null) return []
  for (const node of raw.nodes) {
    if (node.data === null || node.data.type !== 'start') continue
    const inputs = node.data.inputs
    if (!Array.isArray(inputs)) return []
    const defs: WorkflowGraphFieldDef[] = []
    for (const item of inputs) {
      if (!isPlainObject(item)) continue
      const parsed = WorkflowGraphFieldDefSchema.safeParse(item)
      if (parsed.success) defs.push(parsed.data)
    }
    return defs
  }
  return []
}
