/*
 * Document operations (card W3; ui-workflow R17/R21, examples E18/E19, S-10
 * R3): pure functions over the editor document. Each returns a fresh
 * document plus an optional refusal code and never mutates its input.
 * Refusals guard canvas interactions only (R17); semantic validation stays
 * with `POST /workflows/validate` (ui-workflow R19, card W4) — the codes
 * here are the canvas's own vocabulary, not the compile diagnostics.
 *
 * Edge rules (ui-workflow R17, card): a note is never an endpoint (both
 * directions), no self loop, a condition port has exactly one target, the
 * not close a cycle. A node may receive several incoming edges (S-10 E7
 * fan-in; ui-workflow R17 as revised 2026-12-14). Cycle detection matches S-10 R3: implicit
 * `onFailure:{goto}` error edges count alongside the document edges.
 */

import type {
  JsonValue,
  WorkflowGraph,
  WorkflowGraphConditionNode,
  WorkflowGraphEdge,
  WorkflowGraphFieldDef,
  WorkflowGraphNode,
  WorkflowGraphOnFailure,
  WorkflowGraphPosition,
} from '@infinia/v2-protocol'

import type { EditorDocumentData } from './document.js'

/** The kind tag of a graph node (S-10 图模型: start | tool | condition | note). */
export type NodeKind = WorkflowGraphNode['type']

/** The `fromPort` values a caller may hand to `addEdge`/`canConnect`. */
export type EdgePortInput = WorkflowGraphEdge['fromPort']

/**
 * Refusal and lookup-failure codes of the document operations. The first five
 * plus `EDGE_TO_START` (2026-12-16) are the R17 edge refusals (plus start removal from R17's delete rule);
 * `UNKNOWN_NODE`/`UNKNOWN_EDGE` report ids that are not in the document.
 */
export type OperationError =
  | 'START_REQUIRED'
  | 'EDGE_TO_NOTE'
  | 'EDGE_TO_START'
  | 'EDGE_TO_SELF'
  | 'PORT_TAKEN'
  | 'EDGE_CYCLE'
  | 'FROM_PORT_UNKNOWN'
  | 'UNKNOWN_NODE'
  | 'UNKNOWN_EDGE'

/** What every operation returns: the next document, or why it refused. */
export interface OperationResult {
  readonly doc: EditorDocumentData
  /** Refusal code; undefined when the operation was applied. */
  readonly error?: OperationError
}

/**
 * Editable fields of one node, keyed per kind (the inspector forms, R18).
 * Fields of other kinds are ignored by `updateNode`; absent keys keep the
 * node's current values.
 */
export interface NodePatch {
  label?: string
  /** `start` only. */
  inputs?: readonly WorkflowGraphFieldDef[]
  /** `tool` only. */
  tool?: string
  params?: Record<string, JsonValue>
  timeoutMs?: number
  onFailure?: WorkflowGraphOnFailure
  /** `condition` only. */
  expr?: WorkflowGraphConditionNode['expr']
  /** `note` only. */
  text?: string
}

/** Hard length cap of a node id (S-10: `^[a-z][a-z0-9-]{0,63}$`). */
const NODE_ID_MAX_LENGTH = 64

/** Ids continue the graph's scheme with a numeric suffix: `b`, `b-2`, `b-3`… */
function idWithSuffix(base: string, suffix: string): string {
  const room = NODE_ID_MAX_LENGTH - suffix.length
  const kept = base.length > room ? base.slice(0, Math.max(1, room)) : base
  return kept + suffix
}

/** First non-colliding variant of `requested` against the live id set. */
function uniqueNodeId(liveIds: ReadonlySet<string>, requested: string): string {
  if (!liveIds.has(requested)) return requested
  let n = 2
  while (liveIds.has(idWithSuffix(requested, `-${String(n)}`))) n += 1
  return idWithSuffix(requested, `-${String(n)}`)
}

/** The default body of a freshly added node (the inspector fills the rest). */
function defaultNode(id: string, type: NodeKind, position: WorkflowGraphPosition): WorkflowGraphNode {
  switch (type) {
    case 'start':
      return { id, type, inputs: [], position }
    case 'tool':
      return { id, type, tool: '', params: {}, position }
    case 'llm':
      return { id, type, prompt: '', position }
    case 'condition':
      return { id, type, expr: { left: '', op: 'eq', right: '' }, position }
    case 'note':
      return { id, type, text: '', position }
  }
}

/** The node with `id` moved to `position` (kind-preserving). */
function withPosition(node: WorkflowGraphNode, position: WorkflowGraphPosition): WorkflowGraphNode {
  switch (node.type) {
    case 'start':
      return { ...node, position }
    case 'tool':
      return { ...node, position }
    case 'llm':
      return { ...node, position }
    case 'condition':
      return { ...node, position }
    case 'note':
      return { ...node, position }
  }
}

/** A copy of `node` under a new id and position (duplicateSelection). */
function withIdentity(node: WorkflowGraphNode, id: string, position: WorkflowGraphPosition): WorkflowGraphNode {
  return withPosition({ ...node, id }, position)
}

/** Applies an inspector patch to `node`, keeping its kind. */
function mergeNode(node: WorkflowGraphNode, patch: NodePatch): WorkflowGraphNode {
  switch (node.type) {
    case 'start': {
      const next = { ...node }
      if (patch.label !== undefined) next.label = patch.label
      if (patch.inputs !== undefined) next.inputs = [...patch.inputs]
      return next
    }
    case 'tool': {
      const next = { ...node }
      if (patch.label !== undefined) next.label = patch.label
      if (patch.tool !== undefined) next.tool = patch.tool
      if (patch.params !== undefined) next.params = { ...patch.params }
      if (patch.timeoutMs !== undefined) next.timeoutMs = patch.timeoutMs
      if (patch.onFailure !== undefined) next.onFailure = patch.onFailure
      return next
    }
    case 'llm': {
      // Llm fields live in the node itself; the inspector replaces the whole
      // node (onReplaceNode), so the patch only carries the shared label.
      const next = { ...node }
      if (patch.label !== undefined) next.label = patch.label
      return next
    }
    case 'condition': {
      const next = { ...node }
      if (patch.label !== undefined) next.label = patch.label
      if (patch.expr !== undefined) next.expr = patch.expr
      return next
    }
    case 'note': {
      const next = { ...node }
      if (patch.label !== undefined) next.label = patch.label
      if (patch.text !== undefined) next.text = patch.text
      return next
    }
  }
}

/**
 * Adds a node of `type` at `position`. The id continues the graph's scheme:
 * the requested id (or the type name when omitted) gains `-2`, `-3`, …
 * until it does not collide (the shipped templates name ids like `b`, so a
 * second `b` becomes `b-2`).
 */
export function addNode(
  doc: EditorDocumentData,
  type: NodeKind,
  position: WorkflowGraphPosition,
  requestedId?: string,
): OperationResult {
  const liveIds = new Set(doc.graph.nodes.map((node) => node.id))
  const id = uniqueNodeId(liveIds, requestedId ?? type)
  const node = defaultNode(id, type, position)
  return {
    doc: { ...doc, graph: { nodes: [...doc.graph.nodes, node], edges: doc.graph.edges } },
  }
}

/** Applies an inspector patch to one node (R18 form edits, one step). */
export function updateNode(doc: EditorDocumentData, id: string, patch: NodePatch): OperationResult {
  let replaced = false
  const nodes = doc.graph.nodes.map((node) => {
    if (node.id !== id) return node
    replaced = true
    return mergeNode(node, patch)
  })
  if (!replaced) return { doc, error: 'UNKNOWN_NODE' }
  return { doc: { ...doc, graph: { nodes, edges: doc.graph.edges } } }
}

/** Writes one node's canvas position back (drag end, ui-workflow R16). */
export function moveNode(doc: EditorDocumentData, id: string, position: WorkflowGraphPosition): OperationResult {
  let replaced = false
  const nodes = doc.graph.nodes.map((node) => {
    if (node.id !== id) return node
    replaced = true
    return withPosition(node, position)
  })
  if (!replaced) return { doc, error: 'UNKNOWN_NODE' }
  return { doc: { ...doc, graph: { nodes, edges: doc.graph.edges } } }
}

/** Removes a node and its edges; `start` is required and stays (R17). */
export function removeNode(doc: EditorDocumentData, id: string): OperationResult {
  const target = doc.graph.nodes.find((node) => node.id === id)
  if (target === undefined) return { doc, error: 'UNKNOWN_NODE' }
  if (target.type === 'start') return { doc, error: 'START_REQUIRED' }
  const nodes = doc.graph.nodes.filter((node) => node.id !== id)
  const edges = doc.graph.edges.filter((edge) => edge.from !== id && edge.to !== id)
  return { doc: { ...doc, graph: { nodes, edges } } }
}

/** Removes the document edge at `index` (canvas edge delete, R17). */
export function removeEdge(doc: EditorDocumentData, index: number): OperationResult {
  if (!Number.isInteger(index) || index < 0 || index >= doc.graph.edges.length) {
    return { doc, error: 'UNKNOWN_EDGE' }
  }
  const edges = doc.graph.edges.filter((_, at) => at !== index)
  return { doc: { ...doc, graph: { nodes: doc.graph.nodes, edges } } }
}

/**
 * The outgoing port an edge uses for this source, or null when `fromPort`
 * is not legal for the node kind (S-10 Edge rules: start/tool are `out`
 * (absent tolerated), condition must name `then`/`else`).
 */
function normalizedPort(source: WorkflowGraphNode, fromPort: EdgePortInput): 'out' | 'then' | 'else' | null {
  if (source.type === 'condition') return fromPort === 'then' || fromPort === 'else' ? fromPort : null
  if (source.type === 'start' || source.type === 'tool' || source.type === 'llm') {
    return fromPort === undefined || fromPort === 'out' ? 'out' : null
  }
  return null
}

/** Successors along document edges plus the implicit `onFailure:{goto}` edges (S-10 R3). */
function successorsOf(graph: WorkflowGraph): Map<string, string[]> {
  const successors = new Map<string, string[]>()
  const push = (from: string, to: string): void => {
    const list = successors.get(from)
    if (list === undefined) successors.set(from, [to])
    else list.push(to)
  }
  for (const edge of graph.edges) push(edge.from, edge.to)
  for (const node of graph.nodes) {
    const onFailure = node.type === 'tool' || node.type === 'llm' ? node.onFailure : undefined
    if (typeof onFailure === 'object') push(node.id, onFailure.goto)
  }
  return successors
}

/** Is `target` reachable from `from` along the augmented edge set? */
function reaches(successors: Map<string, string[]>, from: string, target: string): boolean {
  const seen = new Set<string>([from])
  const stack = [from]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === undefined) continue
    if (current === target) return true
    for (const next of successors.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next)
        stack.push(next)
      }
    }
  }
  return false
}

type EdgeCheck = { ok: true; port: 'out' | 'then' | 'else' } | { ok: false; error: OperationError }

/**
 * The refusal check shared by `canConnect` and `addEdge`, in the R17 order:
 * unknown endpoint → note → self → bad port → taken condition port → cycle
 * (S-10 R3, goto edges included) → target already has an incoming edge.
 */
function checkEdge(graph: WorkflowGraph, from: string, fromPort: EdgePortInput, to: string): EdgeCheck {
  const source = graph.nodes.find((node) => node.id === from)
  const target = graph.nodes.find((node) => node.id === to)
  if (source === undefined || target === undefined) return { ok: false, error: 'UNKNOWN_NODE' }
  if (source.type === 'note' || target.type === 'note') return { ok: false, error: 'EDGE_TO_NOTE' }
  // The start node only has an output: nothing runs before it.
  if (target.type === 'start') return { ok: false, error: 'EDGE_TO_START' }
  if (from === to) return { ok: false, error: 'EDGE_TO_SELF' }
  const port = normalizedPort(source, fromPort)
  if (port === null) return { ok: false, error: 'FROM_PORT_UNKNOWN' }
  if (
    source.type === 'condition' &&
    graph.edges.some((edge) => edge.from === from && (edge.fromPort ?? 'out') === port)
  ) {
    return { ok: false, error: 'PORT_TAKEN' }
  }
  if (reaches(successorsOf(graph), to, from)) return { ok: false, error: 'EDGE_CYCLE' }
  return { ok: true, port }
}

/**
 * Would this edge be accepted? The canvas calls it while a connection is
 * dragged (E18); null means the edge may be created.
 */
export function canConnect(
  doc: EditorDocumentData,
  from: string,
  fromPort: EdgePortInput,
  to: string,
): OperationError | null {
  const check = checkEdge(doc.graph, from, fromPort, to)
  return check.ok ? null : check.error
}

/** Appends the edge when legal; `out` is stored absent (as templates write it). */
export function addEdge(doc: EditorDocumentData, from: string, fromPort: EdgePortInput, to: string): OperationResult {
  const check = checkEdge(doc.graph, from, fromPort, to)
  if (!check.ok) return { doc, error: check.error }
  const edge: WorkflowGraphEdge = check.port === 'out' ? { from, to } : { from, fromPort: check.port, to }
  return { doc: { ...doc, graph: { nodes: doc.graph.nodes, edges: [...doc.graph.edges, edge] } } }
}

/**
 * Copies the selected nodes as `<id>-copy`, `-copy-2`, …, each shifted
 * +32/+32 px, carrying no edges (⌘/Ctrl+D, R17). Selection ids must exist.
 */
export function duplicateSelection(doc: EditorDocumentData, ids: readonly string[]): OperationResult {
  const liveIds = new Set(doc.graph.nodes.map((node) => node.id))
  for (const id of ids) {
    if (!liveIds.has(id)) return { doc, error: 'UNKNOWN_NODE' }
    // A start node is never duplicated (R17 as revised 2026-12-14).
    if (doc.graph.nodes.some((node) => node.id === id && node.type === 'start')) {
      return { doc, error: 'START_REQUIRED' }
    }
  }
  const clones: WorkflowGraphNode[] = []
  for (const id of ids) {
    const node = doc.graph.nodes.find((entry) => entry.id === id)
    if (node === undefined) continue // guarded above
    const newId = uniqueNodeId(liveIds, `${id}-copy`)
    liveIds.add(newId)
    const position = {
      x: (node.position?.x ?? 0) + 32,
      y: (node.position?.y ?? 0) + 32,
    }
    clones.push(withIdentity(node, newId, position))
  }
  return {
    doc: { ...doc, graph: { nodes: [...doc.graph.nodes, ...clones], edges: doc.graph.edges } },
  }
}

/**
 * Removes the selected nodes and their edges (框选 + Delete, R17).
 * All-or-nothing: any `start` in the selection refuses the whole call.
 */
export function removeSelection(doc: EditorDocumentData, ids: readonly string[]): OperationResult {
  const idSet = new Set(ids)
  let sawStart = false
  for (const id of ids) {
    const node = doc.graph.nodes.find((entry) => entry.id === id)
    if (node === undefined) return { doc, error: 'UNKNOWN_NODE' }
    if (node.type === 'start') sawStart = true
  }
  if (sawStart) return { doc, error: 'START_REQUIRED' }
  const nodes = doc.graph.nodes.filter((node) => !idSet.has(node.id))
  const edges = doc.graph.edges.filter((edge) => !idSet.has(edge.from) && !idSet.has(edge.to))
  return { doc: { ...doc, graph: { nodes, edges } } }
}
