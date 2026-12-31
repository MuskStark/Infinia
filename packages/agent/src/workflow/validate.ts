import { WORKFLOW_GRAPH_MAX_EDGES, WORKFLOW_GRAPH_MAX_NODES } from '@infinia/v2-protocol'

import { workflowDiagnostic } from './diagnostics.js'
import type { WorkflowDiagnostic, WorkflowValidationResult } from './diagnostics.js'
import { isPlainObject, knownNodeType, readRawGraph } from './model.js'
import type { GotoEdge, KnownNode, ToolSchemaInfo, ValidEdge } from './model.js'
import {
  checkConditionNode,
  checkConditionRefs,
  checkStartFields,
  checkToolNode,
  checkToolRefs,
} from './checks.js'
import { checkLlmNode, checkLlmRefs } from './checks-llm.js'
import type { PredecessorLookup } from './checks.js'

const NODE_ID = /^[a-z][a-z0-9-]{0,63}$/

/**
 * Workflow graph validation (S-10 §编译 rules R1–R7, card R2.8a). Pure and
 * I/O-free. The walk is deliberately lenient: `validateWorkflow` accepts any
 * JSON value and reports every violation it can see as a diagnostic, because
 * malformed graphs must reach `details.errors[]` on 422 rather than die as a
 * schema error (S-10 R1). Per-node checks live in `checks.ts`. Diagnostic
 * order is deterministic: shape → start count → ids → edges → cycle →
 * per-node structure → reference checks → goto cycles → reachability.
 */

export interface GraphAnalysis {
  errors: WorkflowDiagnostic[]
  startId: string | null
  nodes: KnownNode[]
  byId: Map<string, KnownNode>
  edges: ValidEdge[]
  gotoEdges: GotoEdge[]
  /** field id → declared type on the (first) start node; empty when unreadable. */
  startFields: Map<string, string>
}

export function analyzeGraph(graph: unknown, tools?: readonly ToolSchemaInfo[]): GraphAnalysis {
  const empty: Omit<GraphAnalysis, 'errors'> = {
    startId: null,
    nodes: [],
    byId: new Map(),
    edges: [],
    gotoEdges: [],
    startFields: new Map(),
  }
  const raw = readRawGraph(graph)
  if (raw === null) {
    return {
      errors: [
        workflowDiagnostic('NO_START', 'graph must be an object with a "nodes" array and an "edges" array (S-10 R1)'),
      ],
      ...empty,
    }
  }
  // S-10 R30〔2026-12-29 补 · 安全审查〕: the size gate short-circuits before
  // any per-node/per-edge walk — the reference checks below are quadratic in
  // the worst case, so an oversized stored graph must not be analyzed. HTTP
  // saves never get here (the protocol schema caps sizes with a 400).
  if (raw.nodes.length > WORKFLOW_GRAPH_MAX_NODES || raw.edges.length > WORKFLOW_GRAPH_MAX_EDGES) {
    return {
      errors: [
        workflowDiagnostic(
          'GRAPH_TOO_LARGE',
          `the graph exceeds the ${WORKFLOW_GRAPH_MAX_NODES}-node / ${WORKFLOW_GRAPH_MAX_EDGES}-edge limit`,
        ),
      ],
      ...empty,
    }
  }
  const errors: WorkflowDiagnostic[] = []

  // Pass 1 — node ids (S-10: "节点 id 合法且唯一（DUPLICATE_ID）").
  const nodes: KnownNode[] = []
  const byId = new Map<string, KnownNode>()
  for (const entry of raw.nodes) {
    if (entry.data === null) {
      errors.push(workflowDiagnostic('DUPLICATE_ID', 'node entry is not an object'))
      continue
    }
    const id = entry.data.id
    if (typeof id !== 'string' || !NODE_ID.test(id)) {
      errors.push(
        workflowDiagnostic('DUPLICATE_ID', 'node id is missing or does not match ^[a-z][a-z0-9-]{0,63}$', {
          node: typeof id === 'string' ? id : undefined,
        }),
      )
      continue
    }
    if (byId.has(id)) {
      errors.push(workflowDiagnostic('DUPLICATE_ID', `node id "${id}" is used more than once`, { node: id }))
      continue
    }
    const known: KnownNode = { index: entry.index, id, data: entry.data }
    nodes.push(known)
    byId.set(id, known)
  }

  // Pass 2 — exactly one start (S-10 R2, NO_START/MULTI_START).
  const starts = nodes.filter((n) => knownNodeType(n) === 'start')
  let startId: string | null = null
  if (starts.length === 0) {
    errors.push(workflowDiagnostic('NO_START', 'graph has no start node'))
  } else {
    const first = starts[0]
    if (first !== undefined) startId = first.id
    if (starts.length > 1) {
      const extra = starts[1]
      errors.push(
        workflowDiagnostic('MULTI_START', `graph has ${starts.length} start nodes; exactly one is allowed`, {
          node: extra?.id,
        }),
      )
    }
  }

  // Pass 3 — edges: endpoints, notes, ports (S-10 Edge rules).
  const edges: ValidEdge[] = []
  const gotoEdges: GotoEdge[] = []
  for (const entry of raw.edges) {
    const at = { edge: entry.index }
    if (entry.data === null) {
      errors.push(workflowDiagnostic('UNKNOWN_NODE', 'edge entry is not an object', at))
      continue
    }
    const fromNode = typeof entry.data.from === 'string' ? byId.get(entry.data.from) : undefined
    const toNode = typeof entry.data.to === 'string' ? byId.get(entry.data.to) : undefined
    if (fromNode === undefined || toNode === undefined) {
      errors.push(workflowDiagnostic('UNKNOWN_NODE', 'edge endpoint does not name a known node', at))
      continue
    }
    if (knownNodeType(fromNode) === 'note' || knownNodeType(toNode) === 'note') {
      errors.push(
        workflowDiagnostic('EDGE_ON_NOTE', 'note nodes may not be edge endpoints', {
          ...at,
          node: knownNodeType(fromNode) === 'note' ? fromNode.id : toNode.id,
        }),
      )
      continue
    }
    const sourceKind = knownNodeType(fromNode)
    const fromPort = entry.data.fromPort
    let port: 'out' | 'then' | 'else' | null = null
    if (sourceKind === 'start' || sourceKind === 'tool' || sourceKind === 'llm') {
      if (fromPort === undefined || fromPort === 'out') port = 'out'
      else errors.push(workflowDiagnostic('BAD_PORT', `a ${sourceKind} node's out port is "out"`, at))
    } else if (sourceKind === 'condition') {
      if (fromPort === 'then' || fromPort === 'else') port = fromPort
      else {
        errors.push(workflowDiagnostic('BAD_PORT', 'a condition edge must declare fromPort "then" or "else"', at))
      }
    }
    if (port !== null) edges.push({ index: entry.index, from: fromNode.id, to: toNode.id, fromPort: port })
  }

  // Pass 4 — cycles along the explicit edges (S-10 R3; goto cycles in pass 7).
  const indegree = new Map<string, number>()
  const successors = new Map<string, string[]>()
  for (const node of nodes) indegree.set(node.id, 0)
  for (const edge of edges) {
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1)
    const list = successors.get(edge.from) ?? []
    list.push(edge.to)
    successors.set(edge.from, list)
  }
  const queue = nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id)
  const settled = new Set<string>()
  while (queue.length > 0) {
    const id = queue.pop()
    if (id === undefined || settled.has(id)) continue
    settled.add(id)
    for (const next of successors.get(id) ?? []) {
      const left = (indegree.get(next) ?? 0) - 1
      indegree.set(next, left)
      if (left === 0) queue.push(next)
    }
  }
  if (settled.size < nodes.length) {
    const stuck = nodes.find((n) => !settled.has(n.id))
    errors.push(
      workflowDiagnostic('CYCLE', `graph contains a cycle through node "${stuck?.id ?? '?'}"`, { node: stuck?.id }),
    )
  }

  // Start field types, for input-reference and type-compatibility checks.
  const startFields = new Map<string, string>()
  const startNode = startId !== null ? byId.get(startId) : undefined
  if (startNode !== undefined && Array.isArray(startNode.data.inputs)) {
    for (const item of startNode.data.inputs) {
      if (isPlainObject(item) && typeof item.id === 'string' && typeof item.type === 'string') {
        startFields.set(item.id, item.type)
      }
    }
  }

  // Pass 5 — per-node structure checks in nodes-array order. Valid goto
  // targets are collected here so every pass below sees the full augmented
  // edge set (explicit edges + implicit goto error edges, S-10 R3).
  for (const node of nodes) {
    const kind = knownNodeType(node)
    if (kind === 'start') checkStartFields(node, errors)
    else if (kind === 'tool') checkToolNode(node, byId, gotoEdges, errors)
    else if (kind === 'llm') checkLlmNode(node, byId, gotoEdges, errors)
    else if (kind === 'condition') checkConditionNode(node, errors)
  }

  const reverse = new Map<string, string[]>()
  const forward = new Map<string, string[]>()
  const link = (from: string, to: string): void => {
    const revList = reverse.get(to) ?? []
    revList.push(from)
    reverse.set(to, revList)
    const fwdList = forward.get(from) ?? []
    fwdList.push(to)
    forward.set(from, fwdList)
  }
  for (const edge of edges) link(edge.from, edge.to)
  for (const edge of gotoEdges) link(edge.from, edge.to)
  const predecessorsOf = predecessorClosures(reverse)

  // Pass 6 — reference checks (need the predecessor sets, hence a second loop
  // over the nodes; order stays the nodes-array order).
  for (const node of nodes) {
    const kind = knownNodeType(node)
    if (kind === 'tool') checkToolRefs(node, byId, startFields, tools, predecessorsOf, errors)
    else if (kind === 'llm') checkLlmRefs(node, byId, startFields, predecessorsOf, errors)
    else if (kind === 'condition') checkConditionRefs(node, byId, startFields, predecessorsOf, errors)
  }

  // Pass 7 — a goto must not close a cycle (S-10 R3, BAD_ONFAILURE).
  for (const edge of gotoEdges) {
    if (edge.to === edge.from || predecessorsOf(edge.from).has(edge.to)) {
      errors.push(
        workflowDiagnostic(
          'BAD_ONFAILURE',
          `onFailure goto from "${edge.from}" closes a cycle back through "${edge.to}"`,
          { node: edge.from },
        ),
      )
    }
  }

  // Pass 8 — reachability from start over the augmented edge set (S-10 R7).
  if (startId !== null) {
    const reached = new Set<string>([startId])
    const stack = [...(forward.get(startId) ?? [])]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined || reached.has(current)) continue
      reached.add(current)
      stack.push(...(forward.get(current) ?? []))
    }
    for (const node of nodes) {
      if (knownNodeType(node) === 'note' || reached.has(node.id)) continue
      errors.push(
        workflowDiagnostic('UNREACHABLE_NODE', `node "${node.id}" is not reachable from start`, { node: node.id }),
      )
    }
  }

  return { errors, startId, nodes, byId, edges, gotoEdges, startFields }
}

/**
 * Predecessor closures of the augmented graph (S-10 R30〔2026-12-29 补 ·
 * 安全审查〕). Each node's set starts from its direct parents and grows by
 * unions of its parents' sets through a worklist fixpoint — shared ancestors
 * are computed once and propagated, where the old per-node depth-first walk
 * re-traversed them for every node (Θ(N²) edge walks on chains). The
 * fixpoint also terminates on cycles (a `goto` that closes one), which the
 * pass-7 cycle check itself needs; a node's own id is stripped from its set
 * so membership answers match the old lookup. The graph size cap (R30)
 * bounds the worst case.
 */
function predecessorClosures(reverse: Map<string, string[]>): PredecessorLookup {
  const childrenOf = new Map<string, string[]>()
  const closures = new Map<string, Set<string>>()
  for (const [child, parents] of reverse) {
    closures.set(child, new Set(parents))
    for (const parent of parents) {
      const list = childrenOf.get(parent) ?? []
      list.push(child)
      childrenOf.set(parent, list)
    }
  }
  const queue: string[] = [...closures.keys()]
  const queued = new Set(queue)
  while (queue.length > 0) {
    const node = queue.pop()
    if (node === undefined) break
    queued.delete(node)
    const set = closures.get(node)
    if (set === undefined) continue
    for (const child of childrenOf.get(node) ?? []) {
      const childSet = closures.get(child)
      if (childSet === undefined) continue
      let grew = false
      if (!childSet.has(node)) {
        childSet.add(node)
        grew = true
      }
      for (const ancestor of set) {
        if (!childSet.has(ancestor)) {
          childSet.add(ancestor)
          grew = true
        }
      }
      if (grew && !queued.has(child)) {
        queue.push(child)
        queued.add(child)
      }
    }
  }
  const lookups = new Map<string, Set<string>>()
  return (id: string) => {
    const cached = lookups.get(id)
    if (cached !== undefined) return cached
    const stripped = new Set(closures.get(id) ?? [])
    stripped.delete(id)
    lookups.set(id, stripped)
    return stripped
  }
}

/** `validateWorkflow` — the whole diagnostics list for one graph (S-10 §编译). */
export function validateWorkflow(graph: unknown, tools?: readonly ToolSchemaInfo[]): WorkflowValidationResult {
  return { errors: analyzeGraph(graph, tools).errors }
}
