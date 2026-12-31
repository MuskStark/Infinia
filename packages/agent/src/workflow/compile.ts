import type { WorkflowGraphConditionOp } from '@infinia/v2-protocol'

import { DEFAULT_STEP_TIMEOUT_MS, asJsonObject, isPlainObject, readRawGraph } from './model.js'
import type {
  CompiledPlan,
  CompiledStep,
  CompileResult,
  ConditionPlanExpr,
  PlanEdge,
  PlanOnFailure,
  ToolSchemaInfo,
} from './model.js'
import { workflowDiagnostic } from './diagnostics.js'
import { analyzeGraph } from './validate.js'

/**
 * Workflow compiler (S-10 §编译, card R2.8a): turns a validated graph into
 * the deterministic step plan the execution engine (next card) consumes.
 * Kahn topological order with nodes-array tie-breaks (R8); `note` and
 * `start` produce no steps — start's activation lives on the first steps'
 * `incoming` edges. Params stay raw: templates resolve at run time.
 */

function normalizeOnFailure(value: unknown): PlanOnFailure {
  if (value === 'continue') return 'continue'
  if (isPlainObject(value) && typeof value.goto === 'string') return { goto: value.goto }
  return 'stop'
}

function nodeKind(node: { data: Record<string, unknown> }): string {
  return typeof node.data.type === 'string' ? node.data.type : ''
}

export function compileWorkflow(graph: unknown, tools?: readonly ToolSchemaInfo[]): CompileResult {
  // S-10 R30〔2026-12-29 补 · 安全审查〕: the analysis runs exactly once per
  // compile — validation and planning share the same `analyzeGraph` product
  // instead of walking the graph twice.
  const analysis = analyzeGraph(graph, tools)
  if (analysis.errors.length > 0) return { ok: false, errors: analysis.errors }
  const raw = readRawGraph(graph)
  if (raw === null) {
    // Unreachable in practice: analyzeGraph already reported NO_START.
    return {
      ok: false,
      errors: [workflowDiagnostic('NO_START', 'graph is not a readable {nodes, edges} object')],
    }
  }

  const stepNodes = analysis.nodes.filter((n) => isStepKind(nodeKind(n)))
  const stepIds = new Set(stepNodes.map((n) => n.id))

  // Incoming edges per step: explicit edges in edge-array order, then the
  // implicit goto error edges in source node-array order. This is the
  // "wait for all active sources" join data the engine's readiness rule
  // (S-10 R9) is computed from.
  const incomingByStep = new Map<string, PlanEdge[]>()
  const addIncoming = (to: string, edge: PlanEdge): void => {
    if (!stepIds.has(to)) return
    const list = incomingByStep.get(to) ?? []
    list.push(edge)
    incomingByStep.set(to, list)
  }
  for (const edge of analysis.edges) addIncoming(edge.to, { from: edge.from, fromPort: edge.fromPort })
  for (const edge of analysis.gotoEdges) addIncoming(edge.to, { from: edge.from, fromPort: 'error' })

  // Topological constraints only bind step→step (start activates instantly),
  // on the augmented edge set so a goto orders its target after its source.
  const indegree = new Map<string, number>(stepNodes.map((n) => [n.id, 0]))
  const stepSuccessors = new Map<string, string[]>()
  const link = (from: string, to: string): void => {
    if (!stepIds.has(from) || !stepIds.has(to)) return
    indegree.set(to, (indegree.get(to) ?? 0) + 1)
    const list = stepSuccessors.get(from) ?? []
    list.push(to)
    stepSuccessors.set(from, list)
  }
  for (const edge of analysis.edges) link(edge.from, edge.to)
  for (const edge of analysis.gotoEdges) link(edge.from, edge.to)

  // Kahn with the nodes-array order as the deterministic tie-break (R8).
  const ordered: typeof stepNodes = []
  const remaining = new Map(indegree)
  const placed = new Set<string>()
  while (ordered.length < stepNodes.length) {
    const next = stepNodes.find((n) => !placed.has(n.id) && (remaining.get(n.id) ?? 0) === 0)
    if (next === undefined) break // defensive; validated graphs are acyclic
    ordered.push(next)
    placed.add(next.id)
    for (const succ of stepSuccessors.get(next.id) ?? []) {
      remaining.set(succ, (remaining.get(succ) ?? 0) - 1)
    }
  }

  const depsOf = (stepId: string): string[] => {
    const deps: string[] = []
    for (const edge of incomingByStep.get(stepId) ?? []) {
      if (edge.from === analysis.startId) continue // start is not a step
      if (!deps.includes(edge.from)) deps.push(edge.from)
    }
    return deps
  }

  const timeoutOf = (data: Record<string, unknown>): number => {
    const timeoutMs = data.timeoutMs
    return typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_STEP_TIMEOUT_MS
  }

  const steps = ordered.map((node): CompiledStep => {
    const kind = nodeKind(node)
    const incoming = incomingByStep.get(node.id) ?? []
    const deps = depsOf(node.id)
    if (kind === 'condition') {
      const expr = node.data.expr
      const planExpr: ConditionPlanExpr | null = isPlainObject(expr)
        ? {
            left: typeof expr.left === 'string' ? expr.left : '',
            op: (typeof expr.op === 'string' ? expr.op : 'eq') as WorkflowGraphConditionOp,
            ...(typeof expr.right === 'string' ? { right: expr.right } : {}),
          }
        : null
      return {
        stepId: node.id,
        kind: 'condition',
        deps,
        incoming,
        timeoutMs: DEFAULT_STEP_TIMEOUT_MS,
        onFailure: 'stop',
        expr: planExpr ?? { left: '', op: 'eq' },
        thenTargets: analysis.edges.filter((e) => e.from === node.id && e.fromPort === 'then').map((e) => e.to),
        elseTargets: analysis.edges.filter((e) => e.from === node.id && e.fromPort === 'else').map((e) => e.to),
      }
    }
    if (kind === 'llm') {
      // R26〔2026-12-15 补〕: an llm step carries the raw templates; the
      // executor renders them and calls the model through `resolveModel`.
      const step: CompiledStep = {
        stepId: node.id,
        kind: 'llm',
        deps,
        incoming,
        timeoutMs: timeoutOf(node.data),
        onFailure: normalizeOnFailure(node.data.onFailure),
        prompt: typeof node.data.prompt === 'string' ? node.data.prompt : '',
      }
      if (typeof node.data.system === 'string') step.system = node.data.system
      if (typeof node.data.temperature === 'number') step.temperature = node.data.temperature
      const responseSchema = asJsonObject(node.data.responseSchema)
      if (responseSchema !== null) step.responseSchema = responseSchema
      return step
    }
    return {
      stepId: node.id,
      kind: 'tool',
      deps,
      incoming,
      timeoutMs: timeoutOf(node.data),
      onFailure: normalizeOnFailure(node.data.onFailure),
      tool: typeof node.data.tool === 'string' ? node.data.tool : '',
      params: asJsonObject(node.data.params) ?? {},
    }
  })

  return { ok: true, plan: { steps } satisfies CompiledPlan }
}

function isStepKind(type: string): boolean {
  return type === 'tool' || type === 'condition' || type === 'llm'
}
