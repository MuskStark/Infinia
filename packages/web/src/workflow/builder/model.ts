/*
 * Pure helpers of the workflow builder (contracts in ./contracts.ts): the
 * source mode of an input value, reference parsing, palette categories and
 * colours, placement of new nodes, and "required inputs missing".
 */
import type { JsonValue, WorkflowGraphPosition } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../canvas/document.js'
import type { CatalogTool, PaletteItem, ToolCategory, VariableRow } from './contracts.js'

const REFERENCE = /^\{\{\s*([^{}\s]+)\s*\}\}$/
const REFERENCE_IN_TEXT = /\{\{\s*([^{}]+?)\s*\}\}/g

/** One reference in our template grammar: `{{input.f}}` or `{{nodes.id.output.x}}`. */
export function inputSourceOf(value: JsonValue | undefined): {
  mode: 'manual' | 'reference' | 'expression'
  reference?: string
} {
  if (typeof value !== 'string') return { mode: 'manual' }
  const exact = REFERENCE.exec(value)
  if (exact !== null) return { mode: 'reference', reference: `{{${exact[1] ?? ''}}}` }
  if (value.includes('{{')) return { mode: 'expression' }
  return { mode: 'manual' }
}

/** Every `{{…}}` body inside a text, trimmed; empty for a text without any. */
export function referencesIn(text: string): string[] {
  return [...text.matchAll(REFERENCE_IN_TEXT)].map((match) => (match[1] ?? '').trim())
}

/**
 * The port to use when an edge from `nodeId` is created implicitly (a
 * reference to that node was picked). A condition node offers its first free
 * branch; every other node its single `out` port.
 */
export function defaultPortOf(nodeId: string, doc: EditorDocumentData): 'out' | 'then' | 'else' | undefined {
  const node = doc.graph.nodes.find((entry) => entry.id === nodeId)
  if (node === undefined || node.type !== 'condition') return undefined
  const taken = new Set(doc.graph.edges.filter((edge) => edge.from === nodeId).map((edge) => edge.fromPort ?? 'out'))
  if (!taken.has('then')) return 'then'
  if (!taken.has('else')) return 'else'
  return undefined
}

/* ------------------------------------------------------------------ */
/* Palette                                                             */
/* ------------------------------------------------------------------ */

/** Identity colours of the node kinds and tool categories (the original's). */
export const KIND_COLORS = {
  llm: '#8e7cc3',
  condition: '#7c6cc4',
  note: '#e0b86a',
  start: '#3f9b6e',
  ai: '#8e7cc3',
  files: '#16a34a',
  commands: '#d97706',
  web: '#2f8f6b',
  computer: '#e0574b',
  interaction: '#e0a02e',
  mcp: '#2aa7bd',
  other: '#6b6f76',
} as const

/** Type vocabulary of inputs, outputs and variable rows (colour = type). */
export const TYPE_COLORS = {
  string: '#4f46e5',
  number: '#0d9488',
  boolean: '#d97706',
  object: '#2563eb',
  array: '#9333ea',
  file: '#16a34a',
  directory: '#16a34a',
  any: '#9ca3af',
} as const

const CATEGORY_BY_TOOL: Readonly<Record<string, ToolCategory>> = {
  'read-file': 'files',
  'write-file': 'files',
  'edit-file': 'files',
  'apply-patch': 'files',
  'list-dir': 'files',
  search: 'files',
  'run-command': 'commands',
  fetch: 'web',
  'search-web': 'web',
  computer: 'computer',
  'ask-user': 'interaction',
  workflow: 'interaction',
}

/**
 * The tools the palette offers by default — the ones that make sense as a
 * workflow step. Session-oriented agent tools (plan mode, memory, todo,
 * child tasks, skills, transcripts) stay behind "Show all tools", as in the
 * original builder. MCP tools (`mcp__<server>__<tool>`) are always listed.
 */
const HIDDEN_TOOLS: ReadonlySet<string> = new Set([
  'enter-plan-mode',
  'exit-plan-mode',
  'memory',
  'read-session',
  'skill',
  'task',
  'task-output',
  'task-stop',
  'todo',
])

/** Whether the palette hides the tool behind "Show all tools". */
export function isHiddenTool(toolName: string): boolean {
  return HIDDEN_TOOLS.has(toolName)
}

/** Which palette group a tool belongs to. */
export function categoryOf(toolName: string, catalog: readonly CatalogTool[]): ToolCategory {
  const known = CATEGORY_BY_TOOL[toolName]
  if (known !== undefined) return known
  if (toolName.startsWith('mcp__')) return 'mcp'
  const entry = catalog.find((tool) => tool.name === toolName)
  return entry?.category ?? 'other'
}

/**
 * The palette: the AI generation node first, then every catalog tool that is
 * callable from a node, grouped by category. Sorted by title inside a group.
 */
export function paletteItems(catalog: readonly CatalogTool[]): PaletteItem[] {
  const tools: PaletteItem[] = catalog
    .filter((tool) => tool.name !== 'workflow')
    .map((tool) => ({
      key: `tool:${tool.name}`,
      title: tool.title ?? tool.name,
      description: tool.description,
      category: tool.category,
      add: { tool: tool.name },
      ...(tool.hidden === true ? { hidden: true } : {}),
    }))
  // Builtin kinds keep this order (AI generation first); tools sort by title.
  const items: PaletteItem[] = [
    {
      key: 'llm',
      // The two builtin kinds carry i18n keys; the palette resolves them.
      title: 'app.workflow.builder.kind.llm',
      description: 'app.workflow.builder.kind.llm.description',
      category: 'ai',
      add: 'llm',
    },
    {
      key: 'condition',
      title: 'app.workflow.builder.kind.condition',
      description: 'app.workflow.builder.kind.condition.description',
      category: 'ai',
      add: 'condition',
    },
    ...tools,
  ]
  const rank: Record<ToolCategory, number> = { ai: 0, files: 1, commands: 2, web: 3, computer: 4, interaction: 5, mcp: 6, other: 7 }
  const builtins = items.filter((item) => item.category === 'ai' && !item.key.startsWith('tool:'))
  const rest = items
    .filter((item) => !builtins.includes(item))
    .sort((left, right) => rank[left.category] - rank[right.category] || left.title.localeCompare(right.title))
  return [...builtins, ...rest]
}

/* ------------------------------------------------------------------ */
/* Placement                                                           */
/* ------------------------------------------------------------------ */

/**
 * Where a node added by click or double-click lands: right of the selected
 * node (the shell then connects the two), else on a 3-column grid.
 */
export function nextPosition(
  doc: EditorDocumentData,
  order: number,
  selectedId: string | null,
): WorkflowGraphPosition {
  const selected = selectedId === null ? undefined : doc.graph.nodes.find((node) => node.id === selectedId)
  if (selected?.position !== undefined) return { x: selected.position.x + 320, y: selected.position.y }
  return { x: 48 + (order % 3) * 290, y: 48 + Math.floor(order / 3) * 180 }
}

/** The next canvas order number: one past the node count. */
export function nextOrder(doc: EditorDocumentData): number {
  return doc.graph.nodes.length
}

/* ------------------------------------------------------------------ */
/* Required inputs                                                     */
/* ------------------------------------------------------------------ */

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim() === ''
  return false
}

/**
 * Required schema properties of an object schema, in declaration order. A
 * listed property that carries a `default` is not required from the user:
 * the registry's JSON Schema (Zod's output view) lists defaulted keys such as
 * read-file's `offsetLine` under `required` (the engine's own check skips
 * them the same way — `agent/src/workflow/checks.ts`).
 */
export function requiredParams(schema: Record<string, unknown> | null): string[] {
  if (schema === null) return []
  const required = schema.required
  const properties = schema.properties
  if (!Array.isArray(required) || typeof properties !== 'object' || properties === null) return []
  const declared = properties as Record<string, unknown>
  return required.filter((name): name is string => {
    if (typeof name !== 'string') return false
    const property = declared[name]
    return property !== undefined && !(typeof property === 'object' && property !== null && 'default' in property)
  })
}

/**
 * How many required inputs a node still lacks (the orange badge). A tool
 * needs its schema's required params; an AI generation node its prompt; a
 * condition its left operand. Notes and the start node need nothing.
 */
export function missingRequiredCount(node: { type: string } & Record<string, unknown>, catalog: readonly CatalogTool[]): number {
  if (node.type === 'tool') {
    const tool = catalog.find((entry) => entry.name === node.tool)
    const params = node.params
    const values = typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {}
    return requiredParams(tool?.schema ?? null).filter((name) => isEmptyValue(values[name])).length
  }
  if (node.type === 'llm') return isEmptyValue(node.prompt) ? 1 : 0
  if (node.type === 'condition') {
    const expr = node.expr as { left?: unknown } | undefined
    return isEmptyValue(expr?.left) ? 1 : 0
  }
  return 0
}

/** Whether a value of `type` can feed a field of `expected` (any matches all). */
export function typesCompatible(expected: string, type: string): boolean {
  if (expected === 'any' || type === 'any') return true
  if (expected === type) return true
  return false
}

/** Greys out a row whose type cannot feed `expected`; keeps the tree shape. */
export function markCompatibility(rows: readonly VariableRow[], expected: string): VariableRow[] {
  return rows.map((row) => ({
    ...row,
    compatible: typesCompatible(expected, row.type),
    ...(row.children !== undefined ? { children: markCompatibility(row.children, expected) } : {}),
  }))
}
