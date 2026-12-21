/*
 * Shared contracts of the workflow builder (rebuilt after the previous
 * generation of the product, 2026-12-15; specs/ui-workflow R30+).
 *
 * Three parts of the builder are written against these types and only these:
 *   builder/            the shell — toolbar, canvas, floating panels, palette,
 *                       node cards, empty state, drafts, keyboard
 *   builder/inspector/  node settings, start settings, workflow settings
 *   builder/run/        the test-run dialog and the Runs panel
 * Nothing here renders; the shell owns the document (`canvas/document.ts`)
 * and passes callbacks down.
 */
import type { Api } from '@infinia/v2-client'
import type { JsonValue, Run, Workflow, WorkflowGraphEdge } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../canvas/document.js'
import type { NodePatch } from '../canvas/operations.js'
import type { RunLiveState } from '../run/useRunLive.js'

/** Which floating panel is open; at most one (the original's one-rail rule). */
export type BuilderPanel = 'none' | 'palette' | 'node' | 'start' | 'settings' | 'runs'

/** How a palette item or a drop asks the shell to add a node. */
export type AddableKind = 'llm' | 'condition' | 'note' | { readonly tool: string }

/** MIME type carried by a palette drag; its data is `AddableKind` as JSON. */
export const NODE_MIME = 'application/x-infinia-node'

/** Palette groups. `ai` holds the AI generation node, `mcp` holds MCP tools. */
export type ToolCategory = 'ai' | 'files' | 'commands' | 'web' | 'computer' | 'interaction' | 'mcp' | 'other'

/** One entry of the tool catalog as the builder shows it. */
export interface CatalogTool {
  readonly name: string
  readonly description: string
  /** JSON Schema of the input, when the catalog carries one. */
  readonly schema: Record<string, unknown> | null
  readonly category: ToolCategory
  /** Localised display name; absent when the catalog copy has none (the name is shown). */
  readonly title?: string
  /** True for tools that only make sense inside a chat session; the palette hides them behind "Show all tools". */
  readonly hidden?: boolean
}

/** A tool or builtin kind as the palette lists it. */
export interface PaletteItem {
  readonly key: string
  readonly title: string
  readonly description: string
  readonly category: ToolCategory
  readonly add: AddableKind
  /** Listed only under the palette's "Show all tools". */
  readonly hidden?: boolean
}

/** Run-time state of one node, derived from the live run (step id = node id). */
export interface NodeRunState {
  readonly status: 'running' | 'completed' | 'failed' | 'skipped'
  /** The step's output as JSON text, truncated to 16 KB. */
  readonly output?: string
  readonly error?: string
}

/** What the builder knows about validation and the live run. */
export interface BuilderContext {
  readonly api: Api | null
  readonly catalog: readonly CatalogTool[]
  /** `POST /workflows/validate` answer for the current document (debounced). */
  readonly validation: { readonly valid: boolean; readonly errors: readonly BuilderIssue[] }
  /** Node id → run state of the run being watched. */
  readonly runStates: ReadonlyMap<string, NodeRunState>
}

export interface BuilderIssue {
  readonly code: string
  readonly message: string
  readonly nodeId?: string
}

/** A field a node needs, with what the inspector needs to render it. */
export interface InputField {
  /** Parameter name (`tool`), or `prompt` / `system` / `temperature` / `responseSchema` (`llm`), or `left` / `right` (`condition`). */
  readonly name: string
  readonly title: string
  readonly description: string
  readonly required: boolean
  /** One of the builder's type names (see TYPE_NAMES in inspector/fieldTypes.ts). */
  readonly type: string
  /** For an enum: the allowed values. */
  readonly enum?: readonly { readonly value: string; readonly label: string }[]
  /** Hidden behind "Advanced". */
  readonly advanced: boolean
  /** Minimum / maximum for numbers. */
  readonly min?: number
  readonly max?: number
}

/** One row of the variable tree (what a reference can point at). */
export interface VariableRow {
  /** The reference text inserted, e.g. `{{inputs.topic}}` or `{{nodes.a.output.text}}`. */
  readonly reference: string
  readonly title: string
  /** The node it comes from; absent for workflow inputs. */
  readonly nodeId?: string
  readonly nodeTitle?: string
  readonly kind: 'input' | 'output'
  readonly type: string
  /** False when the row's type cannot feed the field being edited (shown greyed). */
  readonly compatible: boolean
  readonly children?: readonly VariableRow[]
}

/* ------------------------------------------------------------------ */
/* Shell → inspector                                                   */
/* ------------------------------------------------------------------ */

export interface NodeInspectorProps {
  readonly ctx: BuilderContext
  readonly doc: EditorDocumentData
  readonly nodeId: string
  readonly runState: NodeRunState | undefined
  /** One history step per call. */
  onPatch(id: string, patch: NodePatch): void
  /** For changes the patch cannot express (llm fields live in the node itself). */
  onReplaceNode(id: string, next: JsonValue): void
  onDelete(id: string): void
  /** Focus and centre a node (a reference to it was picked). */
  onFocusNode(id: string): void
  onClose(): void
}

export interface StartInspectorProps {
  readonly ctx: BuilderContext
  readonly doc: EditorDocumentData
  onApplyDoc(next: EditorDocumentData): void
  onClose(): void
}

export interface SettingsDrawerProps {
  readonly workflow: Workflow
  readonly doc: EditorDocumentData
  readonly dirty: boolean
  readonly saving: boolean
  onApplyDoc(next: EditorDocumentData): void
  onSave(): void
  onDeleteWorkflow(): void
  /** Switch the canvas to the raw graph JSON (the only place JSON is offered). */
  onEditJson(): void
  onClose(): void
}

/* ------------------------------------------------------------------ */
/* Shell → run                                                         */
/* ------------------------------------------------------------------ */

export interface RunDialogProps {
  readonly ctx: BuilderContext
  readonly workflow: Workflow
  readonly doc: EditorDocumentData
  onStarted(runId: string): void
  onClose(): void
}

export interface RunsPanelProps {
  readonly ctx: BuilderContext
  readonly workflow: Workflow
  /** The run being watched, live-folded; null before the first run of this session. */
  readonly live: RunLiveState | null
  readonly liveRunId: string | null
  /** Already-loaded history pages. */
  readonly history: readonly Run[]
  readonly historyLoading: boolean
  readonly hasMoreHistory: boolean
  readonly canCancel: boolean
  onStartRun(): void
  onCancelRun(runId: string): void
  onResume(runId: string): void
  onWatch(runId: string): void
  onLoadMoreHistory(): void
  /** Navigate to the workflow page that manages schedules and webhooks. */
  onOpenTriggers(): void
  onClose(): void
}

/** Pure helpers (input source, references, palette, placement) live in ./model.ts. */
