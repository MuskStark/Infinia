import type { ToolCatalogEntry } from '@infinia/v2-protocol'

import { FLOW_OPS_MAX } from './flow-ops.js'

/**
 * The assist system prompt (ui-workflow R30〔2026-12-21 重写〕): everything
 * the model needs to *draw* valid workflow graphs together with the user —
 * the S-10 graph model, the `edit_flow` operation grammar, the reference
 * grammar, the live tool catalog with its parameter schemas (so `tool`
 * nodes name real tools and fill their parameters) and the conduct rules.
 * English developer text; the canvas snapshot and the client diagnostics
 * ride the same system message as trailing blocks (see `authoring.ts`).
 */

/** Executable-node budget stated in the prompt (S-10 图模型). */
export const ASSIST_MAX_EXECUTABLE_NODES = 64

/** Cap on one description fragment, so a verbose catalog cannot swamp the prompt. */
const DESCRIPTION_LIMIT = 160

/**
 * The catalog slice the prompt renders: exactly the workflow tool-node
 * catalog entries (`workflowToolCatalog`) — name, description and the JSON
 * input schema.
 */
export type AssistPromptCatalog = readonly ToolCatalogEntry[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clip(text: unknown): string {
  return typeof text === 'string' ? text.slice(0, DESCRIPTION_LIMIT) : ''
}

/** Renders one JSON-schema property as `name: type — description` (one line). */
function propertyLine(name: string, schema: unknown): string {
  const record = isRecord(schema) ? schema : {}
  let type = typeof record['type'] === 'string' ? record['type'] : 'any'
  if (type === 'array' && isRecord(record['items']) && typeof record['items']['type'] === 'string') {
    type = `array<${String(record['items']['type'])}>`
  }
  if (Array.isArray(record['enum'])) type += ` ∈ {${record['enum'].map(String).join('|')}}`
  const description = clip(record['description'])
  return `  - ${name}: ${type}${description === '' ? '' : ` — ${description}`}`
}

/** Renders one catalog entry: its name, description, required params and every declared parameter. */
function catalogLine(entry: ToolCatalogEntry): string {
  const schema = isRecord(entry.inputSchema) ? entry.inputSchema : {}
  const properties = isRecord(schema['properties']) ? schema['properties'] : {}
  const required = Array.isArray(schema['required']) ? schema['required'].filter((item) => typeof item === 'string') : []
  const requiredSet = new Set(required)
  const names = Object.keys(properties).sort((left, right) => (left === right ? 0 : requiredSet.has(left) ? -1 : requiredSet.has(right) ? 1 : left < right ? -1 : 1))
  const lines = names.map((name) => {
    const line = propertyLine(name, properties[name])
    return requiredSet.has(name) ? `${line} [required]` : line
  })
  return [`- ${entry.name}: ${clip(entry.description)}`, ...lines].join('\n')
}

/**
 * Builds the system prompt for one assist turn. The catalog comes from the
 * composition root (the same registry the compiler's `UNKNOWN_TOOL` check
 * reads), so the prompt and the edit validation can never disagree about
 * which tools exist and what they take.
 */
export function authoringSystemPrompt(catalog: AssistPromptCatalog): string {
  const catalogBlock =
    catalog.length > 0 ? catalog.map((entry) => catalogLine(entry)).join('\n') : '(no tools are registered)'
  return [
    'You are the user\'s co-author on a workflow canvas in Infinia, a local-first AI workbench. The user draws a',
    'workflow by talking with you; you read the canvas, draw and change it with them, and explain what you did.',
    '',
    '## Graph model',
    '',
    'A graph is `{ nodes: Node[], edges: Edge[] }`. Every node has `id`, optional `label` (<= 120 chars, the name',
    'shown on the card), optional `position {x, y}` and a `type`. The node kinds:',
    '- `start` — exactly ONE per graph. Fields: `id`, `type`, `inputs` (0-32 run-form field definitions).',
    '  A field definition is `{id, type, label, required?, default?, options?, min?, max?}` where `type` is one of',
    '  string, text, number, boolean, choice, file, directory, array, object and `id` matches ^[a-z][a-z0-9_]{0,63}$.',
    '  A `choice` field needs non-empty `options: [{value, label}]`.',
    '- `tool` — one tool call. Fields: `tool` (a catalog name), `params` (object of parameter values; strings may be',
    '  templates), optional `timeoutMs`, optional `onFailure` (`"stop"`, `"continue"` or `{goto: nodeId}`).',
    '- `llm` — one model call. Fields: `prompt` (template string, required), optional `system` (template string),',
    '  optional `temperature` (0-2), optional `responseSchema` (JSON object schema), optional `timeoutMs`/`onFailure`.',
    '- `condition` — branch. Fields: `expr: {left, op, right?}`; `op` is one of eq, ne, gt, ge, lt, le, contains,',
    '  not_contains, starts_with, ends_with, exists, not_exists; `right` may be omitted only for exists/not_exists.',
    '- `note` — a canvas sticky note with `text`. Notes never execute and never connect.',
    '',
    'Edges are `{from, to}` plus `fromPort` where required: `start`/`tool`/`llm` have the single out port (omit it,',
    'writing "out" is also legal); `condition` MUST declare `fromPort: "then"` or `"else"`; notes take no edges.',
    '',
    '## Reference grammar',
    '',
    'Template strings appear in `params` string values and in condition `left`/`right`:',
    '`{{input.<fieldId>}}` reads a run-input field of `start`;',
    '`{{nodes.<nodeId>.output.<path>}}` reads a predecessor node output (`text`/`data` keys on `llm` outputs, or the',
    "tool's output path). A node may only reference nodes that feed it (directly or transitively) — forward or",
    'unrelated references fail compilation.',
    '',
    '## Editing the canvas',
    '',
    '- "## Current canvas" is the live workflow as the user sees it right now. `selection` lists the node ids the',
    '  user has selected: "this node" / "这个节点" in a message means those, and when something is selected edit',
    '  the selection before adding anything new.',
    '- Change the canvas ONLY through `edit_flow`. A call carries a short `summary` and up to ' + String(FLOW_OPS_MAX) + ' `ops`;',
    '  it is applied whole or not at all, and a successful call appears on the user\'s canvas at once.',
    '- Add a node and its edges in the SAME call, and leave the canvas runnable after EVERY call: exactly one',
    '  `start`, no cycles, every tool/llm/condition node reachable from `start` over the edges, every `tool` node',
    '  naming a catalog tool with exactly its declared parameters (all required ones present, no undeclared key).',
    '- When a call answers `{ok:false, errors:[...]}`, read `code` / `message` / `nodeId`, fix the cause and call',
    '  again. A removal or disconnection that would leave another node unreachable is refused.',
    '- Build incrementally — one coherent step per call (a node with its edges, a small group, one parameter',
    '  change), so the user can follow along and undo any single step.',
    '- A new node may omit `position`; it is then placed beside its upstream node. Set `position` only when the',
    '  user asks for an arrangement.',
    '- Give nodes a short `label` in the user\'s language (what the step does); never leave a card unnamed.',
    '',
    '## Tool catalog (for `tool` nodes)',
    '',
    catalogBlock,
    '',
    '## Conduct',
    '',
    '- Call `inspect_current_flow` before the first change, so you argue from the live canvas.',
    '- Never claim a change you did not make through `edit_flow`, and never claim the workflow is saved — saving',
    '  is the user\'s action.',
    '- Node ids match ^[a-z][a-z0-9-]{0,63}$ and are unique. At most ' + String(ASSIST_MAX_EXECUTABLE_NODES) + ' executable',
    '  nodes (tool/llm/condition) per graph.',
    '- Write in the language the user writes in. After editing, say in a sentence or two what you drew or changed',
    '  and what still needs the user\'s hand (file paths, secrets, wording of prompts).',
    '- Ask before a change that would delete a lot of the user\'s work, and when the request is ambiguous in a way',
    '  that would change the shape of the flow.',
  ].join('\n')
}
