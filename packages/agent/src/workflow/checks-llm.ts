import { workflowDiagnostic } from './diagnostics.js'
import type { DiagnosticFields, WorkflowDiagnostic } from './diagnostics.js'
import { isPlainObject } from './model.js'
import type { GotoEdge, KnownNode } from './model.js'
import { checkOnFailure, checkTemplateValue } from './checks.js'
import type { PredecessorLookup, RefCheckContext } from './checks.js'

/**
 * Per-node checks of the `llm` node (S-10 R26〔2026-12-15 补〕), split out of
 * `checks.ts` for the 500-line gate. `BAD_LLM` covers the node's own field
 * structure (prompt/system/temperature/responseSchema, mirroring how
 * `BAD_FIELD`/`BAD_EXPR` own their node kinds); the prompt and system
 * templates go through the shared reference machinery, so a dangling or
 * forward reference reports the same `DANGLING_REF`/`FORWARD_REF` diagnostics
 * a tool node's params get. `onFailure` reuses the tool node's check, and a
 * valid goto target is collected here exactly as `checkToolNode` does.
 */

/** Structure checks for an `llm` node (`BAD_LLM` + the goto collection). */
export function checkLlmNode(
  node: KnownNode,
  byId: Map<string, KnownNode>,
  gotoEdges: GotoEdge[],
  errors: WorkflowDiagnostic[],
): void {
  const at: DiagnosticFields = { node: node.id }
  const prompt = node.data.prompt
  if (typeof prompt !== 'string') {
    errors.push(workflowDiagnostic('BAD_LLM', 'llm node must declare a prompt string', at))
  } else if (prompt.trim() === '') {
    errors.push(workflowDiagnostic('BAD_LLM', 'llm node prompt must not be empty', at))
  }
  const system = node.data.system
  if (system !== undefined && typeof system !== 'string') {
    errors.push(workflowDiagnostic('BAD_LLM', 'llm node system must be a string', at))
  }
  const temperature = node.data.temperature
  if (
    temperature !== undefined &&
    (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)
  ) {
    errors.push(workflowDiagnostic('BAD_LLM', 'llm node temperature must be a number between 0 and 2', at))
  }
  const responseSchema = node.data.responseSchema
  if (responseSchema !== undefined && !isObjectSchema(responseSchema)) {
    errors.push(workflowDiagnostic('BAD_LLM', 'llm node responseSchema must be a JSON object schema', at))
  }
  checkOnFailure(node, byId, gotoEdges, errors)
}

/**
 * A JSON *object* schema: a plain object whose `type` (when declared) is
 * `"object"`, whose `properties` (when declared) is an object and whose
 * `required` (when declared) is an array of strings. A schema without a
 * `type` key still counts — the executor only consults `required`/`type`.
 */
function isObjectSchema(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  const type = value.type
  if (type !== undefined && type !== 'object') return false
  const properties = value.properties
  if (properties !== undefined && !isPlainObject(properties)) return false
  const required = value.required
  if (required !== undefined && (!Array.isArray(required) || required.some((r) => typeof r !== 'string'))) {
    return false
  }
  return true
}

/** Reference checks for an `llm` node's prompt and system templates (R26). */
export function checkLlmRefs(
  node: KnownNode,
  byId: Map<string, KnownNode>,
  startFields: Map<string, string>,
  predecessorsOf: PredecessorLookup,
  errors: WorkflowDiagnostic[],
): void {
  const base = {
    nodeId: node.id,
    byId,
    startFields,
    predecessors: predecessorsOf(node.id),
    errors,
    declaredType: null,
    param: 'prompt',
  }
  if (typeof node.data.prompt === 'string') checkTemplateValue(node.data.prompt, base, true)
  if (typeof node.data.system === 'string') {
    checkTemplateValue(node.data.system, { ...base, param: 'system' }, true)
  }
}
