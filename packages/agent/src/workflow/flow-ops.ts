import { z } from 'zod'

import {
  JsonValueSchema,
  WorkflowGraphNodeSchema,
  type AssistReceipt,
  type JsonValue,
  type WorkflowGraph,
  type WorkflowGraphNode,
} from '@infinia/v2-protocol'

import type { WorkflowDiagnostic } from './diagnostics.js'
import { validateWorkflow } from './validate.js'
import type { ToolSchemaInfo } from './model.js'

/**
 * The canvas edit operations of the authoring copilot (specs/workflow R28,
 * 2026-12-21 rewrite): the five operations `edit_flow` accepts, applied
 * **atomically** to a copy of the turn's canvas. One `applyFlowOps` call is
 * one tool call: either every operation lands (shape checks per operation,
 * then the whole resulting graph through the workflow compiler with the tool
 * catalog) and the caller gets the new graph plus the change receipt, or the
 * copy is discarded and the model gets the coded errors. Positions of nodes
 * the model adds without one come from the deterministic placement heuristic
 * at the bottom (next free slot right of the first upstream, else below the
 * bounding box) — the client keeps the user's manual layout for every other
 * node, so an assist turn never reshuffles the canvas. The compiler gate
 * rejects only the errors a call introduces (see `applyFlowOps`).
 */

/** The op list budget of one `edit_flow` call. */
export const FLOW_OPS_MAX = 64

/** Grid constants of the placement heuristic — matches web `canvas/layout.ts`. */
const COLUMN_PITCH = 300
const ROW_PITCH = 130
const ORIGIN_X = 40
const ORIGIN_Y = 40

/** One canvas operation, discriminated on `op` (the `edit_flow` grammar). */
export const FlowOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add_node'), node: WorkflowGraphNodeSchema }),
  z.strictObject({ op: z.literal('update_node'), id: z.string().min(1), fields: z.record(z.string(), JsonValueSchema) }),
  z.strictObject({ op: z.literal('remove_node'), id: z.string().min(1) }),
  z.strictObject({
    op: z.literal('connect'),
    from: z.string().min(1),
    to: z.string().min(1),
    fromPort: z.enum(['out', 'then', 'else']).optional(),
  }),
  z.strictObject({
    op: z.literal('disconnect'),
    from: z.string().min(1),
    to: z.string().min(1),
    fromPort: z.enum(['out', 'then', 'else']).optional(),
  }),
])
export type FlowOp = z.output<typeof FlowOpSchema>

/** One failed operation or compiler diagnostic, in the assist answer shape. */
export interface FlowOpsError {
  code: string
  message: string
  nodeId?: string
}

export type FlowOpsResult =
  | { ok: true; graph: WorkflowGraph; changedNodeIds: string[]; receipt: AssistReceipt }
  | { ok: false; errors: FlowOpsError[] }

function emptyReceipt(): AssistReceipt {
  return { addedNodes: 0, removedNodes: 0, updatedNodes: 0, addedEdges: 0, removedEdges: 0 }
}

/** A node's out port as the edge identity reads it (an absent `fromPort` = out). */
function portOf(fromPort: string | undefined, sourceType: string): string {
  if (fromPort !== undefined) return fromPort
  return sourceType === 'condition' ? '' : 'out'
}

/** The placement heuristic: assigns positions to the named position-less nodes. */
function placeNewNodes(graph: WorkflowGraph, ids: readonly string[]): void {
  if (ids.length === 0) return
  const occupied = new Set<string>()
  let minX = ORIGIN_X
  let maxY = ORIGIN_Y - ROW_PITCH
  for (const node of graph.nodes) {
    if (node.position === undefined) continue
    occupied.add(`${node.position.x},${node.position.y}`)
    minX = Math.min(minX, node.position.x)
    maxY = Math.max(maxY, node.position.y)
  }
  for (const id of ids) {
    const node = graph.nodes.find((entry) => entry.id === id)
    if (node === undefined || node.position !== undefined) continue
    // First incoming edge's source is the anchor; a note or a disconnected
    // add falls below the bounding box, left-aligned.
    const incoming = graph.edges.find((edge) => edge.to === id)
    const source = incoming === undefined ? undefined : graph.nodes.find((entry) => entry.id === incoming.from)
    let x: number
    let y: number
    if (source?.position !== undefined) {
      x = source.position.x + COLUMN_PITCH
      y = source.position.y
    } else {
      x = minX
      y = maxY + ROW_PITCH
    }
    while (occupied.has(`${x},${y}`)) y += ROW_PITCH
    node.position = { x: Math.round(x), y: Math.round(y) }
    occupied.add(`${x},${y}`)
    maxY = Math.max(maxY, y)
  }
}

/**
 * Applies `ops` to a copy of `graph`. All-or-nothing: a malformed op, a
 * dangling reference, an illegal connection or a compiler failure of the
 * final graph discards the whole call. `tools` backs the compiler's catalog
 * checks (`UNKNOWN_TOOL` and friends), exactly like the previous proposal
 * validation.
 */
export function applyFlowOps(input: unknown, graph: WorkflowGraph, tools: readonly ToolSchemaInfo[]): FlowOpsResult {
  const parsedOps = z.array(FlowOpSchema).max(FLOW_OPS_MAX).safeParse(input)
  if (!parsedOps.success) {
    return { ok: false, errors: [{ code: 'BAD_OPS', message: `ops is not a valid operation list: ${parsedOps.error.message}` }] }
  }
  const ops = parsedOps.data
  if (ops.length === 0) {
    return { ok: false, errors: [{ code: 'BAD_OPS', message: 'ops must not be empty' }] }
  }

  // The working copy: JSON value in, JSON value out — a discarded apply
  // never leaks into the caller's graph.
  const working = JSON.parse(JSON.stringify(graph)) as WorkflowGraph
  const changed = new Set<string>()
  const receipt = emptyReceipt()
  const unplaced: string[] = []

  for (const op of ops) {
    if (op.op === 'add_node') {
      const node = op.node
      if (working.nodes.some((entry) => entry.id === node.id)) {
        return { ok: false, errors: [{ code: 'DUPLICATE_NODE_ID', message: `node "${node.id}" already exists`, nodeId: node.id }] }
      }
      working.nodes.push(node)
      changed.add(node.id)
      receipt.addedNodes += 1
      if (node.position === undefined) unplaced.push(node.id)
      continue
    }
    if (op.op === 'update_node') {
      const node = working.nodes.find((entry) => entry.id === op.id)
      if (node === undefined) {
        return { ok: false, errors: [{ code: 'NODE_MISSING', message: `node "${op.id}" does not exist`, nodeId: op.id }] }
      }
      if ('id' in op.fields || 'type' in op.fields) {
        return {
          ok: false,
          errors: [{ code: 'BAD_OP', message: 'update_node fields must not set id or type', nodeId: op.id }],
        }
      }
      const merged = { ...node, ...(op.fields as Record<string, JsonValue>) }
      const parsed = WorkflowGraphNodeSchema.safeParse(merged)
      if (!parsed.success) {
        return {
          ok: false,
          errors: [{ code: 'BAD_OP', message: `update on "${op.id}" produced an invalid node: ${parsed.error.message}`, nodeId: op.id }],
        }
      }
      working.nodes = working.nodes.map((entry) => (entry.id === op.id ? (parsed.data as WorkflowGraphNode) : entry))
      changed.add(op.id)
      receipt.updatedNodes += 1
      continue
    }
    if (op.op === 'remove_node') {
      const node = working.nodes.find((entry) => entry.id === op.id)
      if (node === undefined) {
        return { ok: false, errors: [{ code: 'NODE_MISSING', message: `node "${op.id}" does not exist`, nodeId: op.id }] }
      }
      const before = working.edges.length
      working.nodes = working.nodes.filter((entry) => entry.id !== op.id)
      working.edges = working.edges.filter((edge) => edge.from !== op.id && edge.to !== op.id)
      receipt.removedEdges += before - working.edges.length
      changed.add(op.id)
      receipt.removedNodes += 1
      continue
    }
    if (op.op === 'connect') {
      const source = working.nodes.find((entry) => entry.id === op.from)
      const target = working.nodes.find((entry) => entry.id === op.to)
      if (source === undefined || target === undefined) {
        const missing = source === undefined ? op.from : op.to
        return { ok: false, errors: [{ code: 'NODE_MISSING', message: `node "${missing}" does not exist`, nodeId: missing }] }
      }
      if (source.type === 'note' || target.type === 'note') {
        return {
          ok: false,
          errors: [{ code: 'BAD_OP', message: 'note nodes take no edges', nodeId: source.type === 'note' ? op.from : op.to }],
        }
      }
      const port = portOf(op.fromPort, source.type)
      if (source.type === 'condition') {
        if (port !== 'then' && port !== 'else') {
          return {
            ok: false,
            errors: [{ code: 'BAD_OP', message: 'a condition node connects from "then" or "else"', nodeId: op.from }],
          }
        }
      } else if (port !== 'out') {
        return { ok: false, errors: [{ code: 'BAD_OP', message: `a ${source.type} node only connects from "out"`, nodeId: op.from }] }
      }
      if (op.from === op.to) {
        return { ok: false, errors: [{ code: 'BAD_OP', message: 'a node cannot connect to itself', nodeId: op.from }] }
      }
      const identity = `${op.from}|${port}|${op.to}`
      const duplicate = working.edges.some(
        (edge) => `${edge.from}|${edge.fromPort ?? 'out'}|${edge.to}` === identity,
      )
      if (duplicate) {
        return { ok: false, errors: [{ code: 'BAD_OP', message: `edge ${identity} already exists`, nodeId: op.from }] }
      }
      const edge: WorkflowGraph['edges'][number] = port === 'out' ? { from: op.from, to: op.to } : { from: op.from, fromPort: port, to: op.to }
      working.edges.push(edge)
      receipt.addedEdges += 1
      continue
    }
    // disconnect
    const port = op.fromPort ?? 'out'
    const identity = `${op.from}|${port}|${op.to}`
    const before = working.edges.length
    working.edges = working.edges.filter((edge) => `${edge.from}|${edge.fromPort ?? 'out'}|${edge.to}` !== identity)
    if (working.edges.length === before) {
      return { ok: false, errors: [{ code: 'BAD_OP', message: `no edge ${identity} exists`, nodeId: op.from }] }
    }
    receipt.removedEdges += before - working.edges.length
  }

  placeNewNodes(working, unplaced)
  // The compiler is the final gate, but only for errors this call introduces:
  // a user's mid-edit canvas may already carry diagnostics (an unconnected
  // node, a missing parameter), and asking the model to fix them must stay
  // possible. Pre-existing ones are keyed by everything but the edge index,
  // which shifts when edges are added or removed.
  const key = (diagnostic: WorkflowDiagnostic): string =>
    [diagnostic.code, diagnostic.node, diagnostic.tool, diagnostic.param, diagnostic.message].join('|')
  const carried = new Set(validateWorkflow(graph, tools).errors.map(key))
  const errors = validateWorkflow(working, tools).errors.filter((diagnostic) => !carried.has(key(diagnostic)))
  if (errors.length > 0) {
    return {
      ok: false,
      errors: errors.map((diagnostic) => {
        const error: FlowOpsError = { code: diagnostic.code, message: diagnostic.message }
        if (diagnostic.node !== undefined) error.nodeId = diagnostic.node
        return error
      }),
    }
  }
  return { ok: true, graph: working, changedNodeIds: [...changed], receipt }
}
