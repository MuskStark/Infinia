import { z } from 'zod'

import { ToolErrorSchema } from '../events.js'

import { WorkflowGraphSchema } from './workflow-graph.js'

/**
 * AI 协作搭建（workflow authoring copilot, ui-workflow R30〔2026-12-21 重写;
 * service semantics: specs/workflow R28〕): the `POST /api/v1/workflows/assist`
 * request/response contracts. The builder's copilot panel sends one message
 * per turn plus the conversation so far, the live canvas (with the user's
 * current node selection) and the client-computed diagnostics. The answer is
 * a one-shot SSE stream. Nothing here writes a workflow: the model edits a
 * server-side canvas copy through the `edit_flow` authoring tool, and every
 * validated edit reaches the client as an `assist.applied` event that the
 * builder folds onto the canvas as one undoable history step. The user's
 * explicit save remains the only persistence path.
 */

/** One past turn of the assist conversation (the panel's transcript slice). */
export const AssistMessageSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
})
export type AssistMessage = z.infer<typeof AssistMessageSchema>

/** The live canvas the model sees each turn: identity + the current graph. */
export const AssistCanvasSchema = z.strictObject({
  name: z.string(),
  description: z.string().optional(),
  graph: WorkflowGraphSchema,
  /** The ids the user has selected on the canvas (≤ 32), for "this node" turns. */
  selection: z.array(z.string().min(1)).max(32).optional(),
})
export type AssistCanvas = z.infer<typeof AssistCanvasSchema>

/**
 * `POST /workflows/assist` body: `message` ≤ 8 000 characters, at most 40
 * history turns, at most 100 diagnostic lines (the builder's own lint list,
 * carried verbatim as text), `model` ≤ 200 characters.
 */
export const AssistRequestSchema = z.strictObject({
  message: z.string().min(1).max(8000),
  history: z.array(AssistMessageSchema).max(40),
  canvas: AssistCanvasSchema,
  diagnostics: z.array(z.string()).max(100).optional(),
  /**
   * The model id the copilot must use this turn (the builder's model picker,
   * ui-workflow R39); absent = the settings default model.
   */
  model: z.string().min(1).max(200).optional(),
})
export type AssistRequest = z.infer<typeof AssistRequestSchema>

/**
 * The per-edit counts of one `assist.applied` event: how the panel renders
 * the receipt badge (「+n 节点 · −m 连线」) without diffing graphs itself.
 */
export const AssistReceiptSchema = z.strictObject({
  addedNodes: z.number().int().min(0),
  removedNodes: z.number().int().min(0),
  updatedNodes: z.number().int().min(0),
  addedEdges: z.number().int().min(0),
  removedEdges: z.number().int().min(0),
})
export type AssistReceipt = z.infer<typeof AssistReceiptSchema>

/**
 * The stream's per-edit event (`assist.applied`): one validated `edit_flow`
 * call. `summary` is the call's one-line summary, `changedNodeIds` the nodes
 * the call added/updated/removed (the client keeps live positions of every
 * node outside this list), `receipt` the diff counts, `graph` the complete
 * canvas after the edit.
 */
export const AssistAppliedSchema = z.strictObject({
  summary: z.string().min(1).max(500),
  changedNodeIds: z.array(z.string().min(1)).max(128),
  receipt: AssistReceiptSchema,
  graph: WorkflowGraphSchema,
})
export type AssistApplied = z.infer<typeof AssistAppliedSchema>

/**
 * The assist stream's event set (SSE `event:` = `type`, `data:` = the whole
 * event). A deliberate standalone union, not members of the session-log
 * `EventSchema`: the assist stream is request-scoped (no session log, so no
 * `seq`/`sessionId` envelope) and the addition stays purely additive. The
 * failure member reuses the existing coded-error shape (`ToolErrorSchema`)
 * — a mid-stream model/transport failure cannot change the HTTP status, so
 * it rides the stream as `event: error`.
 */
export const AssistEventSchema = z.discriminatedUnion('type', [
  /** One chunk of the assistant's visible text. */
  z.strictObject({ type: z.literal('assist.delta'), text: z.string() }),
  /**
   * Tool activity for the panel's activity list: one event per call per
   * state transition (`calling` → `done`/`failed`); `detail` is a one-line
   * outcome note.
   */
  z.strictObject({
    type: z.literal('assist.tool'),
    id: z.string(),
    name: z.string(),
    state: z.enum(['calling', 'done', 'failed']),
    detail: z.string().optional(),
  }),
  /** One applied edit: see `AssistAppliedSchema` (ui-workflow R30). */
  z.strictObject({ type: z.literal('assist.applied'), ...AssistAppliedSchema.shape }),
  /** The turn ended normally (a failure ends with the error event instead). */
  z.strictObject({ type: z.literal('assist.done') }),
  /** A coded failure after the stream opened (see above). */
  z.strictObject({ type: z.literal('error'), error: ToolErrorSchema }),
])
export type AssistEvent = z.infer<typeof AssistEventSchema>
