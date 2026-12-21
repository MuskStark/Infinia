import { WorkflowGraphConditionOps, WorkflowGraphFieldTypes } from '@infinia/v2-protocol'

import { workflowDiagnostic } from './diagnostics.js'
import type { DiagnosticFields, WorkflowDiagnostic } from './diagnostics.js'
import { knownNodeType, isPlainObject } from './model.js'
import type { GotoEdge, KnownNode, TemplateRef, ToolSchemaInfo } from './model.js'
import { parseTemplateString, wholeStringRef } from './template.js'

/**
 * Per-node validation checks (S-10 §编译 rules R2–R6, card R2.8a), split out
 * of `validate.ts` for the 500-line gate. Pure functions over the raw node
 * data; each check pushes diagnostics in a fixed, deterministic order. Every
 * new diagnostic carries English developer text (S-15 error envelope).
 */

/** Field type → JSON Schema type for the R6 compatibility table. */
const FIELD_TYPE_TO_JSON: Record<string, string> = {
  string: 'string',
  text: 'string',
  choice: 'string',
  file: 'string',
  directory: 'string',
  number: 'number',
  boolean: 'boolean',
  array: 'array',
  object: 'object',
}

const FIELD_ID = /^[a-z][a-z0-9_]{0,63}$/
const MAX_INPUT_FIELDS = 32

export function typesCompatible(fieldType: string, declaredType: string): boolean {
  const json = FIELD_TYPE_TO_JSON[fieldType]
  if (json === undefined) return true
  if (declaredType === 'integer') return json === 'number'
  return json === declaredType
}

export function checkStartFields(node: KnownNode, errors: WorkflowDiagnostic[]): void {
  const at: DiagnosticFields = { node: node.id }
  const inputs = node.data.inputs
  if (!Array.isArray(inputs)) {
    errors.push(workflowDiagnostic('BAD_FIELD', 'start.inputs must be an array of field definitions', at))
    return
  }
  if (inputs.length > MAX_INPUT_FIELDS) {
    errors.push(
      workflowDiagnostic('BAD_FIELD', `start.inputs accepts at most ${MAX_INPUT_FIELDS} field definitions`, at),
    )
  }
  const seen = new Set<string>()
  for (let i = 0; i < inputs.length; i += 1) {
    const item = inputs[i]
    if (!isPlainObject(item)) {
      errors.push(workflowDiagnostic('BAD_FIELD', `field definition at inputs[${i}] must be an object`, at))
      continue
    }
    const id = item.id
    const param: DiagnosticFields = typeof id === 'string' ? { node: node.id, param: id } : { node: node.id }
    if (typeof id !== 'string' || !FIELD_ID.test(id)) {
      errors.push(
        workflowDiagnostic('BAD_FIELD', 'field id is missing or does not match ^[a-z][a-z0-9_]{0,63}$', param),
      )
      continue
    }
    if (seen.has(id)) {
      errors.push(workflowDiagnostic('BAD_FIELD', `field id "${id}" is defined more than once`, param))
      continue
    }
    seen.add(id)
    if (typeof item.label !== 'string') {
      errors.push(workflowDiagnostic('BAD_FIELD', `field "${id}" must declare a label`, param))
    }
    const type = item.type
    if (typeof type !== 'string' || !(WorkflowGraphFieldTypes as readonly string[]).includes(type)) {
      errors.push(workflowDiagnostic('BAD_FIELD', `field "${id}" has an unknown type`, param))
      continue
    }
    let optionValues: string[] | null = null
    if (type === 'choice') {
      const options = item.options
      const optionsOk =
        Array.isArray(options) &&
        options.length > 0 &&
        options.every((o) => isPlainObject(o) && typeof o.value === 'string' && typeof o.label === 'string')
      if (!optionsOk) {
        errors.push(workflowDiagnostic('BAD_FIELD', `choice field "${id}" needs a non-empty options list`, param))
      } else {
        optionValues = (options as Record<string, unknown>[]).map((o) => String(o.value))
      }
    }
    for (const bound of ['min', 'max'] as const) {
      if (item[bound] !== undefined && typeof item[bound] !== 'number') {
        errors.push(workflowDiagnostic('BAD_FIELD', `field "${id}" bound "${bound}" must be a number`, param))
      }
    }
    const defaultValue = item.default
    if (defaultValue !== undefined && !defaultMatchesType(type, defaultValue, optionValues)) {
      errors.push(workflowDiagnostic('BAD_FIELD', `field "${id}" default does not match its declared type`, param))
    }
    if (
      type === 'number' &&
      typeof defaultValue === 'number' &&
      Number.isFinite(defaultValue) &&
      ((typeof item.min === 'number' && defaultValue < item.min) ||
        (typeof item.max === 'number' && defaultValue > item.max))
    ) {
      errors.push(workflowDiagnostic('BAD_FIELD', `field "${id}" default is outside its min/max bounds`, param))
    }
  }
}

function defaultMatchesType(type: string, value: unknown, optionValues: string[] | null): boolean {
  switch (type) {
    case 'string':
    case 'text':
    case 'file':
    case 'directory':
      return typeof value === 'string'
    case 'choice':
      return typeof value === 'string' && (optionValues?.includes(value) ?? true)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isPlainObject(value)
    default:
      return true
  }
}

/** Structure checks for a tool node; valid goto targets are collected here. */
export function checkToolNode(
  node: KnownNode,
  byId: Map<string, KnownNode>,
  gotoEdges: GotoEdge[],
  errors: WorkflowDiagnostic[],
): void {
  if (node.data.tool === 'workflow') {
    errors.push(
      workflowDiagnostic(
        'WORKFLOW_TOOL',
        'the "workflow" tool may not be used as a node tool (nested workflows are forbidden, S-10 R17)',
        { node: node.id },
      ),
    )
    return
  }
  checkOnFailure(node, byId, gotoEdges, errors)
}

export function checkOnFailure(
  node: KnownNode,
  byId: Map<string, KnownNode>,
  gotoEdges: GotoEdge[],
  errors: WorkflowDiagnostic[],
): void {
  const onFailure = node.data.onFailure
  if (onFailure === undefined) return
  if (typeof onFailure === 'string') {
    if (onFailure !== 'stop' && onFailure !== 'continue') {
      errors.push(
        workflowDiagnostic('BAD_ONFAILURE', `onFailure must be "stop", "continue" or {goto}, got "${onFailure}"`, {
          node: node.id,
        }),
      )
    }
    return
  }
  if (!isPlainObject(onFailure)) {
    errors.push(
      workflowDiagnostic('BAD_ONFAILURE', 'onFailure must be "stop", "continue" or {goto: nodeId}', { node: node.id }),
    )
    return
  }
  const rawTarget = onFailure.goto
  if (typeof rawTarget !== 'string') {
    errors.push(
      workflowDiagnostic('BAD_ONFAILURE', 'onFailure goto target must be a node id string', { node: node.id }),
    )
    return
  }
  const targetNode = byId.get(rawTarget)
  if (targetNode === undefined) {
    errors.push(
      workflowDiagnostic('BAD_ONFAILURE', `onFailure goto target "${rawTarget}" does not exist`, { node: node.id }),
    )
    return
  }
  const kind = knownNodeType(targetNode)
  if (kind !== 'tool' && kind !== 'llm' && kind !== 'condition') {
    errors.push(
      workflowDiagnostic(
        'BAD_ONFAILURE',
        `onFailure goto target "${rawTarget}" must be a tool, llm or condition node`,
        {
          node: node.id,
        },
      ),
    )
    return
  }
  gotoEdges.push({ from: node.id, to: rawTarget })
}

/** Structure checks for a condition node (S-10 §条件真值表, `BAD_EXPR`). */
export function checkConditionNode(node: KnownNode, errors: WorkflowDiagnostic[]): void {
  const expr = node.data.expr
  const at: DiagnosticFields = { node: node.id }
  if (!isPlainObject(expr)) {
    errors.push(workflowDiagnostic('BAD_EXPR', 'condition expr must be an object {left, op, right?}', at))
    return
  }
  const op = expr.op
  if (typeof op !== 'string' || !(WorkflowGraphConditionOps as readonly string[]).includes(op)) {
    errors.push(
      workflowDiagnostic('BAD_EXPR', `condition op ${JSON.stringify(op ?? null)} is not a known operator`, at),
    )
    return
  }
  if (typeof expr.left !== 'string') {
    errors.push(workflowDiagnostic('BAD_EXPR', 'condition expr.left must be a template string', at))
    return
  }
  // R27〔2026-12-15 补〕: exactly the two existence ops take no right operand.
  if (op === 'exists' || op === 'not_exists') {
    if (expr.right !== undefined) {
      errors.push(workflowDiagnostic('BAD_EXPR', `condition op "${op}" takes no right operand`, at))
    }
    return
  }
  if (typeof expr.right !== 'string') {
    errors.push(workflowDiagnostic('BAD_EXPR', `condition op "${op}" requires a right operand`, at))
    return
  }
  if (expr.right !== undefined && typeof expr.right !== 'string') {
    errors.push(workflowDiagnostic('BAD_EXPR', 'condition expr.right must be a template string', at))
  }
}

export interface RefCheckContext {
  readonly nodeId: string
  readonly byId: Map<string, KnownNode>
  readonly startFields: Map<string, string>
  readonly predecessors: Set<string> | null
  readonly errors: WorkflowDiagnostic[]
  readonly declaredType: string | null
  readonly param: string
}

export type PredecessorLookup = (id: string) => Set<string>

export function checkTemplateValue(value: unknown, ctx: RefCheckContext, isWholeParam: boolean): void {
  if (typeof value === 'string') {
    const parsed = parseTemplateString(value)
    if (!parsed.ok) {
      ctx.errors.push(
        workflowDiagnostic('TEMPLATE_SYNTAX', parsed.message, { node: ctx.nodeId, param: ctx.param }),
      )
      return
    }
    const whole = isWholeParam ? wholeStringRef(value) : null
    for (const segment of parsed.segments) {
      if (segment.kind !== 'ref') continue
      const isTheWholeRef = whole !== null && sameRef(segment.ref, whole)
      checkRef(segment.ref, isTheWholeRef ? whole : null, ctx)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) checkTemplateValue(item, ctx, false)
    return
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) checkTemplateValue(value[key], ctx, false)
  }
}

function sameRef(a: TemplateRef, b: TemplateRef): boolean {
  if (a.root !== b.root) return false
  if (a.root === 'input' && b.root === 'input') return a.field === b.field
  if (a.root === 'nodes' && b.root === 'nodes') return a.node === b.node
  return false
}

function checkRef(ref: TemplateRef, wholeRef: TemplateRef | null, ctx: RefCheckContext): void {
  const at: DiagnosticFields = { node: ctx.nodeId, param: ctx.param }
  if (ref.root === 'input') {
    if (ctx.startFields !== null && !ctx.startFields.has(ref.field)) {
      ctx.errors.push(
        workflowDiagnostic(
          'UNKNOWN_INPUT_FIELD',
          `template references input field "${ref.field}", which start does not define`,
          at,
        ),
      )
      return
    }
    if (
      wholeRef !== null &&
      ctx.declaredType !== null &&
      !typesCompatible(ctx.startFields.get(ref.field) ?? '', ctx.declaredType)
    ) {
      ctx.errors.push(
        workflowDiagnostic(
          'TYPE_MISMATCH',
          `whole-string reference input.${ref.field} (type ${String(ctx.startFields.get(ref.field))}) is not compatible with the parameter's declared type "${ctx.declaredType}"`,
          at,
        ),
      )
    }
    return
  }
  const target = ctx.byId.get(ref.node)
  if (target === undefined) {
    ctx.errors.push(workflowDiagnostic('DANGLING_REF', `template references unknown node "${ref.node}"`, at))
    return
  }
  const targetKind = knownNodeType(target)
  if (targetKind === 'start' || targetKind === 'note') {
    ctx.errors.push(
      workflowDiagnostic(
        'DANGLING_REF',
        `node "${ref.node}" cannot be referenced via nodes. (only tool, llm and condition outputs can)`,
        at,
      ),
    )
    return
  }
  if (ctx.predecessors !== null && !ctx.predecessors.has(ref.node)) {
    ctx.errors.push(
      workflowDiagnostic(
        'FORWARD_REF',
        `template references node "${ref.node}", which is not a transitive predecessor`,
        at,
      ),
    )
  }
}

/** Reference checks for a tool node's params (R5, R6, E15). */
export function checkToolRefs(
  node: KnownNode,
  byId: Map<string, KnownNode>,
  startFields: Map<string, string>,
  tools: readonly ToolSchemaInfo[] | undefined,
  predecessorsOf: PredecessorLookup,
  errors: WorkflowDiagnostic[],
): void {
  const params = node.data.params
  if (!isPlainObject(params)) return // defensive; the schema guarantees an object
  if (node.data.tool === 'workflow') return // WORKFLOW_TOOL already reported in pass 5
  const base = { nodeId: node.id, byId, startFields, predecessors: predecessorsOf(node.id), errors }
  const toolName = typeof node.data.tool === 'string' ? node.data.tool : null
  const catalog = tools === undefined ? null : new Map<string, ToolSchemaInfo>(tools.map((t) => [t.name, t]))
  const entry = catalog !== null && toolName !== null ? catalog.get(toolName) : undefined

  if (catalog !== null && (toolName === null || entry === undefined)) {
    errors.push(
      workflowDiagnostic('UNKNOWN_TOOL', `tool "${toolName ?? String(node.data.tool)}" is not in the tool registry`, {
        node: node.id,
        tool: toolName ?? undefined,
      }),
    )
    return
  }
  if (catalog === null || entry === undefined) {
    // Without a catalogue the engine-side checks are unknowable; templates
    // are still validated.
    for (const key of Object.keys(params)) {
      checkTemplateValue(params[key], { ...base, declaredType: null, param: key }, true)
    }
    return
  }
  const schema = entry.parameters
  const properties = isPlainObject(schema) && isPlainObject(schema.properties) ? schema.properties : null
  // `z.toJSONSchema` lists defaulted keys (e.g. read-file's `offsetLine`) in
  // `required`, but a defaulted property never needs to be in `params` — the
  // tool's schema fills it at run time (S-10 R4 semantic requiredness).
  const required =
    isPlainObject(schema) && Array.isArray(schema.required)
      ? schema.required.filter(
          (r): r is string =>
            typeof r === 'string' && !(isPlainObject(properties?.[r]) && 'default' in properties[r]),
        )
      : []
  for (const key of Object.keys(params)) {
    if (properties !== null && !(key in properties)) {
      errors.push(
        workflowDiagnostic('UNKNOWN_PARAM', `params key "${key}" is not declared by tool "${toolName}"`, {
          node: node.id,
          tool: toolName ?? undefined,
          param: key,
        }),
      )
    }
  }
  for (const key of required) {
    if (!(key in params)) {
      errors.push(
        workflowDiagnostic('MISSING_PARAM', `tool "${String(toolName)}" requires params key "${key}"`, {
          node: node.id,
          tool: toolName ?? undefined,
          param: key,
        }),
      )
    }
  }
  for (const key of Object.keys(params)) {
    const declaration = properties !== null ? properties[key] : undefined
    const declaredType =
      isPlainObject(declaration) && typeof declaration.type === 'string' ? declaration.type : null
    checkTemplateValue(params[key], { ...base, declaredType, param: key }, true)
  }
}

/** Reference checks for a condition node's expression sides (no target type). */
export function checkConditionRefs(
  node: KnownNode,
  byId: Map<string, KnownNode>,
  startFields: Map<string, string>,
  predecessorsOf: PredecessorLookup,
  errors: WorkflowDiagnostic[],
): void {
  const expr = node.data.expr
  if (!isPlainObject(expr)) return // already reported BAD_EXPR in the structure pass
  const base = {
    nodeId: node.id,
    byId,
    startFields,
    predecessors: predecessorsOf(node.id),
    errors,
    declaredType: null,
    param: 'expr.left',
  }
  if (typeof expr.left === 'string') checkTemplateValue(expr.left, base, true)
  if (typeof expr.right === 'string') checkTemplateValue(expr.right, { ...base, param: 'expr.right' }, true)
}
