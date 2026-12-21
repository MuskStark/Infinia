import type { ChatTool, JsonValue } from '@infinia/v2-protocol'

import { applyFlowOps, FLOW_OPS_MAX, type FlowOpsError } from './flow-ops.js'
import type { ToolSchemaInfo } from './model.js'

/**
 * The two authoring tools of the copilot (specs/workflow R28, 2026-12-21
 * rewrite): the only functions the authoring model may call. Both are pure
 * closures over the turn's current canvas — they never read the store, never
 * touch the registry's execution pipeline and never write the workflow.
 * `edit_flow` applies its operations to a copy atomically and hands the new
 * canvas back to the turn loop, which emits it as `assist.applied`. No
 * approval is ever asked for them.
 */

/** The read tool: re-reads the canvas mid-conversation. */
export const ASSIST_INSPECT_TOOL: ChatTool = {
  name: 'inspect_current_flow',
  description:
    'Read the current workflow canvas as it is right now: its name, description and the full graph ' +
    '(nodes with positions, edges). Call this before the first change, and again whenever you are unsure ' +
    'what the canvas holds.',
  parameters: { type: 'object', properties: {}, required: [] },
}

/** The edit tool: a list of operations applied atomically; each call lands on the canvas at once. */
export const ASSIST_EDIT_TOOL: ChatTool = {
  name: 'edit_flow',
  description:
    'Change the workflow canvas. Pass a short summary and 1-' + String(FLOW_OPS_MAX) + ' operations; they are applied ' +
    'together or not at all. A failed call answers with the errors to fix — the canvas stays as it was. A successful ' +
    'call lands on the user\'s canvas immediately as one undoable step (it is not saved until the user saves). ' +
    'Add a node and connect it in the SAME call: every tool/llm/condition node must be reachable from start.',
  parameters: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'One line (<= 500 chars) naming the change, shown to the user.' },
      ops: {
        type: 'array',
        description: 'The operations, applied in order.',
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: ['add_node', 'update_node', 'remove_node', 'connect', 'disconnect'],
              description:
                'add_node: append `node`. update_node: merge `fields` into node `id` (id/type cannot change). ' +
                'remove_node: delete node `id` and its edges. connect: add an edge `from` → `to` ' +
                '(`fromPort` "then"/"else" is required when `from` is a condition). disconnect: remove that edge.',
            },
            node: { type: 'object', description: 'add_node only: the complete node.' },
            id: { type: 'string', description: 'update_node / remove_node only.' },
            fields: { type: 'object', description: 'update_node only: the node fields to set.' },
            from: { type: 'string', description: 'connect / disconnect only: the source node id.' },
            to: { type: 'string', description: 'connect / disconnect only: the target node id.' },
            fromPort: { type: 'string', enum: ['out', 'then', 'else'], description: 'connect / disconnect only.' },
          },
          required: ['op'],
        },
      },
    },
    required: ['summary', 'ops'],
  },
}

/** Exactly these two, in offer order. */
export const ASSIST_TOOLS: readonly ChatTool[] = [ASSIST_INSPECT_TOOL, ASSIST_EDIT_TOOL]

/** What a tool call answers the model with. */
export type AssistToolAnswer = { ok: true } | { ok: false; errors: FlowOpsError[] }

/** The unknown-tool answer (the model was only offered the two above). */
export function unknownToolAnswer(name: string): AssistToolAnswer {
  return { ok: false, errors: [{ code: 'UNKNOWN_TOOL', message: `no authoring tool named "${name}" exists` }] }
}

/**
 * `inspect_current_flow` body: returns the canvas JSON it was given, so the
 * model can re-read the canvas as the turn has left it so far.
 */
export function inspectCurrentFlow(canvas: JsonValue): JsonValue {
  return canvas
}

/** Shape errors of the `edit_flow` arguments themselves (before any op runs). */
export function editArgumentsError(message: string): AssistToolAnswer {
  return { ok: false, errors: [{ code: 'BAD_EDIT', message }] }
}

export function isEditSummary(summary: unknown): summary is string {
  return typeof summary === 'string' && summary.length > 0 && summary.length <= 500
}

/**
 * `edit_flow` body: `applyFlowOps` over the turn's current canvas. The tool
 * only validates and computes; the caller decides what becomes of the
 * returned graph.
 */
export function runEditFlow(
  ops: unknown,
  canvas: Parameters<typeof applyFlowOps>[1],
  tools: readonly ToolSchemaInfo[],
): ReturnType<typeof applyFlowOps> {
  return applyFlowOps(ops, canvas, tools)
}
