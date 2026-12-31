import { z } from 'zod'

/**
 * Workflow graph model (S-10 §图模型, card R2.8a): nodes, edges, canvas
 * positions and the `.ipk` document envelope. This file owns the *shape* of
 * a graph; every semantic rule (single start, acyclicity, port legality,
 * reference resolution, type compatibility) is a compile diagnostic in
 * `packages/agent/src/workflow/` and surfaces as `details.errors[]` on 422
 * `UNPROCESSABLE_WORKFLOW_INVALID`.
 *
 * `http/workflow.ts` keeps passing `Workflow.graph` through as a JSON value
 * so clients stay tolerant of graphs written by other spec versions; services
 * validate with the workflow compiler before persisting or running.
 */

/** Kind tag of an exported `.ipk` document (S-10 §文档格式, R18). */
export const WORKFLOW_GRAPH_KIND = 'infinia-workflow'
/** The only supported graph spec version; older documents are rejected. */
export const WORKFLOW_GRAPH_SPEC_VERSION = 1

/**
 * Graph size caps (S-10 R1〔2026-12-29 补 · 安全审查〕, R30): the schema
 * rejects oversized graphs with a 400 before they ever reach the compiler,
 * whose reference checks are quadratic in the worst case. Stored graphs that
 * predate the caps surface the `GRAPH_TOO_LARGE` compile diagnostic instead.
 */
export const WORKFLOW_GRAPH_MAX_NODES = 500
export const WORKFLOW_GRAPH_MAX_EDGES = 1000

const NODE_ID = /^[a-z][a-z0-9-]{0,63}$/
const FIELD_ID = /^[a-z][a-z0-9_]{0,63}$/

/** Local JSON passthrough (kept file-local to stay decoupled from workflow.ts). */
const JsonSchema = z.json()
type Json = z.output<typeof JsonSchema>

/** Canvas layout hint; compilers and executors ignore its value (S-10 概念). */
export const WorkflowGraphPositionSchema = z.strictObject({ x: z.number(), y: z.number() })
export type WorkflowGraphPosition = z.output<typeof WorkflowGraphPositionSchema>

/** The nine run-form field types (S-10 FieldDef; S-18 F3.3). */
export const WorkflowGraphFieldTypes = [
  'string',
  'text',
  'number',
  'boolean',
  'choice',
  'file',
  'directory',
  'array',
  'object',
] as const

/**
 * One run-input field definition on the `start` node. Shape only: the
 * choice/default/bounds semantics are `BAD_FIELD` diagnostics.
 */
export const WorkflowGraphFieldDefSchema = z.strictObject({
  id: z.string().regex(FIELD_ID),
  type: z.enum(WorkflowGraphFieldTypes),
  label: z.string(),
  required: z.boolean().optional(),
  default: JsonSchema.optional(),
  options: z.array(z.strictObject({ value: z.string(), label: z.string() })).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
})
export type WorkflowGraphFieldDef = z.output<typeof WorkflowGraphFieldDefSchema>

/**
 * Comparison operators of a `condition` node (S-10 §条件真值表, R27〔2026-12-15
 * 补〕: the full twelve). `exists` / `not_exists` may omit `right`; every
 * other operator requires it.
 */
export const WorkflowGraphConditionOps = [
  'eq',
  'ne',
  'gt',
  'ge',
  'lt',
  'le',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'exists',
  'not_exists',
] as const
export const WorkflowGraphConditionOpSchema = z.enum(WorkflowGraphConditionOps)
export type WorkflowGraphConditionOp = (typeof WorkflowGraphConditionOps)[number]

/**
 * A template string. Syntax (`{{input.f}}`, `{{nodes.id.output.path}}`,
 * escapes) is checked by the workflow compiler, not here.
 */
export const WorkflowGraphTemplateSchema = z.string()

/** Failure strategy of a tool step; `{goto}` names the recovery node. */
export const WorkflowGraphOnFailureSchema = z.union([
  z.literal('stop'),
  z.literal('continue'),
  z.strictObject({ goto: z.string().regex(NODE_ID) }),
])
export type WorkflowGraphOnFailure = z.output<typeof WorkflowGraphOnFailureSchema>

const NodeCommon = {
  id: z.string().regex(NODE_ID),
  /** Optional; ≤ 120 characters (S-10 Node 公共字段). */
  label: z.string().max(120).optional(),
  position: WorkflowGraphPositionSchema.optional(),
} as const

/** Entry node: exactly one per graph; defines the run form (0–32 fields). */
export const WorkflowGraphStartNodeSchema = z.strictObject({
  ...NodeCommon,
  type: z.literal('start'),
  inputs: z.array(WorkflowGraphFieldDefSchema).max(32),
})
export type WorkflowGraphStartNode = z.output<typeof WorkflowGraphStartNodeSchema>

/** One tool call with parameter templates. */
export const WorkflowGraphToolNodeSchema = z.strictObject({
  ...NodeCommon,
  type: z.literal('tool'),
  tool: z.string(),
  params: z.record(z.string(), JsonSchema),
  timeoutMs: z.number().positive().optional(),
  onFailure: WorkflowGraphOnFailureSchema.optional(),
})
export type WorkflowGraphToolNode = z.output<typeof WorkflowGraphToolNodeSchema>

/** Branch node; `exists`/`not_exists` may omit `right` (shape only, see `BAD_EXPR`). */
export const WorkflowGraphConditionNodeSchema = z.strictObject({
  ...NodeCommon,
  type: z.literal('condition'),
  expr: z.strictObject({
    left: WorkflowGraphTemplateSchema,
    op: WorkflowGraphConditionOpSchema,
    right: WorkflowGraphTemplateSchema.optional(),
  }),
})
export type WorkflowGraphConditionNode = z.output<typeof WorkflowGraphConditionNodeSchema>

/**
 * One model call (R26〔2026-12-15 补〕). `prompt`/`system` are template strings;
 * `responseSchema` is a JSON object schema (its `required`/`type` keys are what
 * the executor validates the answer against). Port legality (one `out`, like a
 * `tool` node) is a compile diagnostic — this file stays shape-only.
 */
export const WorkflowGraphLlmNodeSchema = z.strictObject({
  ...NodeCommon,
  type: z.literal('llm'),
  prompt: z.string(),
  system: z.string().optional(),
  /** Sampling temperature, 0–2 (S-06 request field); compile checks the range. */
  temperature: z.number().min(0).max(2).optional(),
  /** JSON object schema the answer's `data` must satisfy; shape only here. */
  responseSchema: z.record(z.string(), JsonSchema).optional(),
  timeoutMs: z.number().positive().optional(),
  onFailure: WorkflowGraphOnFailureSchema.optional(),
})
export type WorkflowGraphLlmNode = z.output<typeof WorkflowGraphLlmNodeSchema>

/** Canvas sticky note; never compiled and never connected (S-10 概念). */
export const WorkflowGraphNoteNodeSchema = z.strictObject({
  ...NodeCommon,
  type: z.literal('note'),
  text: z.string(),
})
export type WorkflowGraphNoteNode = z.output<typeof WorkflowGraphNoteNodeSchema>

export const WorkflowGraphNodeSchema = z.discriminatedUnion('type', [
  WorkflowGraphStartNodeSchema,
  WorkflowGraphToolNodeSchema,
  WorkflowGraphLlmNodeSchema,
  WorkflowGraphConditionNodeSchema,
  WorkflowGraphNoteNodeSchema,
])
export type WorkflowGraphNode = z.output<typeof WorkflowGraphNodeSchema>

/**
 * Directed edge `{from, fromPort?, to}`. Port *legality* per source type is
 * a compile diagnostic (`BAD_PORT`/`EDGE_ON_NOTE`); the schema accepts the
 * union of legal port names so envelope mismatches stay diagnosable.
 */
export const WorkflowGraphEdgeSchema = z.strictObject({
  from: z.string().regex(NODE_ID),
  fromPort: z.enum(['out', 'then', 'else']).optional(),
  to: z.string().regex(NODE_ID),
})
export type WorkflowGraphEdge = z.output<typeof WorkflowGraphEdgeSchema>

/** `Workflow.graph` (S-10 §接口 图模型): `{ nodes: Node[], edges: Edge[] }`, size-capped (R30). */
export const WorkflowGraphSchema = z.strictObject({
  nodes: z.array(WorkflowGraphNodeSchema).max(WORKFLOW_GRAPH_MAX_NODES),
  edges: z.array(WorkflowGraphEdgeSchema).max(WORKFLOW_GRAPH_MAX_EDGES),
})
export type WorkflowGraph = z.output<typeof WorkflowGraphSchema>

/**
 * Exported `.ipk` document (S-10 §文档格式): the strict canonical envelope.
 * (`http/workflow.ts` deliberately keeps a lenient variant of the import body
 * so wrong envelopes answer 422 instead of a 400 shape error.)
 */
export const WorkflowGraphDocumentSchema = z.strictObject({
  kind: z.literal(WORKFLOW_GRAPH_KIND),
  specVersion: z.literal(WORKFLOW_GRAPH_SPEC_VERSION),
  name: z.string(),
  exportedAt: z.iso.datetime().optional(),
  graph: WorkflowGraphSchema,
})
export type WorkflowGraphDocument = z.output<typeof WorkflowGraphDocumentSchema>
