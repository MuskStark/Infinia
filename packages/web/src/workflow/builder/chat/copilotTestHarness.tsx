/*
 * Shared jsdom harness for the AI co-author component tests (ui-workflow R30
 *〔2026-12-21 重写〕; tests-only): the fixtures (a one-node document, a tool
 * catalog, applied-edit events), a `mountPanel` that scripts
 * `api.workflows.assist` as an async generator over the chat page's recording
 * fake fetch, and the `data-part` query helpers. Both CopilotPanel.test.tsx
 * and CopilotDock.test.tsx mount the full `CopilotPanel` through it. Since
 * R39 there is no launcher: the composer input is present from mount, and
 * `expandComposer` opens the conversation card by focusing it.
 */
import { fireEvent, render } from '@testing-library/react'
import { expect, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { AssistApplied, AssistEvent, AssistReceipt, AssistRequest, WorkflowGraph } from '@infinia/v2-protocol'

import { createFakeApi, jsonResponse } from '../../../test/chatHarness.js'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import CopilotPanel from './CopilotPanel.js'
import type { BuilderContext, CatalogTool } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

export const DOC: EditorDocumentData = {
  name: '发布前检查',
  description: '先核对版本号。',
  graph: {
    nodes: [{ id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } }],
    edges: [],
  },
}

export const CATALOG: readonly CatalogTool[] = [
  { name: 'read-file', description: 'Reads a file.', schema: null, category: 'files' },
  { name: 'write-file', description: 'Writes a file.', schema: null, category: 'files' },
]

export const GRAPH_WITH_READ: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } },
    { id: 'read', type: 'tool', tool: 'read-file', params: { path: '/a.txt' }, position: { x: 340, y: 40 } },
  ],
  edges: [{ from: 'start', to: 'read' }],
}

const GRAPH_WITH_PACK: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } },
    { id: 'read', type: 'tool', tool: 'read-file', params: { path: '/a.txt' }, position: { x: 340, y: 40 } },
    { id: 'pack', type: 'llm', prompt: '总结', position: { x: 640, y: 40 } },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'pack' },
  ],
}

export const RECEIPT_ADD: AssistReceipt = {
  addedNodes: 1,
  removedNodes: 0,
  updatedNodes: 0,
  addedEdges: 1,
  removedEdges: 0,
}

/** The applied-edit event of the assist stream. */
export type AppliedEvent = Extract<AssistEvent, { type: 'assist.applied' }>

export function appliedEdit(summary: string, changedNodeIds: string[], graph: WorkflowGraph, receipt: AssistReceipt): AppliedEvent {
  return { type: 'assist.applied', summary, changedNodeIds, receipt, graph }
}

export const FIRST_EDIT = (): AppliedEvent => appliedEdit('新增读取节点', ['read'], GRAPH_WITH_READ, RECEIPT_ADD)
export const SECOND_EDIT = (): AppliedEvent => appliedEdit('新增总结节点', ['pack'], GRAPH_WITH_PACK, RECEIPT_ADD)

export type AssistStream = (request: AssistRequest, signal: AbortSignal | undefined) => AsyncGenerator<AssistEvent>

export interface MountOptions {
  doc?: EditorDocumentData
  catalog?: readonly CatalogTool[]
  validation?: BuilderContext['validation']
  selectionIds?: readonly string[]
  workflowId?: string
  onApplied?: (applied: AssistApplied, base: WorkflowGraph) => EditorDocumentData | null
  /** When given, a no-model failure offers the 「去选择模型」 action. */
  onOpenModelSettings?: () => void
}

export interface World {
  captured: { request: AssistRequest | null; signal: AbortSignal | null }
  onApplied: Mock<(applied: AssistApplied, base: WorkflowGraph) => EditorDocumentData | null>
  focusNode: Mock<(id: string) => void>
  openModelSettings: Mock<() => void>
  assist: Mock
}

/** Mounts the panel with `api.workflows.assist` scripted as an async generator. */
export function mountPanel(stream: AssistStream, overrides: MountOptions = {}): World {
  const captured: { request: AssistRequest | null; signal: AbortSignal | null } = { request: null, signal: null }
  const fake = createFakeApi(() => jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } }))
  const assist = vi.spyOn(fake.api.workflows, 'assist').mockImplementation(async function* (request, options) {
    captured.request = request
    captured.signal = options?.signal ?? null
    yield* stream(request, options?.signal)
  })
  const ctx: BuilderContext = {
    api: fake.api,
    catalog: overrides.catalog ?? CATALOG,
    validation: overrides.validation ?? { valid: true, errors: [] },
    runStates: new Map(),
  }
  const onApplied = vi.fn(
    overrides.onApplied ??
      ((applied: AssistApplied): EditorDocumentData => ({
        name: DOC.name,
        ...(DOC.description !== undefined ? { description: DOC.description } : {}),
        graph: applied.graph,
      })),
  )
  const focusNode = vi.fn()
  const openModelSettings = vi.fn(overrides.onOpenModelSettings)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CopilotPanel
      ctx={ctx}
      doc={overrides.doc ?? DOC}
      workflowId={overrides.workflowId ?? 'w_1'}
      selectionIds={overrides.selectionIds ?? []}
      onApplied={onApplied}
      focusNode={focusNode}
      onOpenModelSettings={overrides.onOpenModelSettings === undefined ? undefined : openModelSettings}
      picker={null}
    />
    </QueryClientProvider>,
  )
  return { captured, onApplied, focusNode, openModelSettings, assist }
}

export const part = (name: string): HTMLElement | null => document.querySelector(`[data-part="${name}"]`)
export const parts = (name: string): HTMLElement[] => Array.from(document.querySelectorAll(`[data-part="${name}"]`))
export const sendState = (): string | null => part('chat-send')?.getAttribute('data-state') ?? null
export const clearButton = (): HTMLButtonElement => part('chat-clear') as HTMLButtonElement

/** The composer input; it is there from mount — there is no launcher (R39). */
export function composerInput(): HTMLTextAreaElement {
  const area = part('chat-composer-input') as HTMLTextAreaElement
  expect(area).toBeTruthy()
  return area
}

/** Focuses the composer input, which expands the conversation card (R39). */
export function expandComposer(): HTMLTextAreaElement {
  const area = composerInput()
  fireEvent.focus(area)
  expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('true')
  return area
}

export function typeAndEnter(area: HTMLTextAreaElement, text: string): void {
  fireEvent.change(area, { target: { value: text } })
  fireEvent.keyDown(area, { key: 'Enter' })
}

/** A stream the test holds shut until `release()` — for mid-stream asserts. */
export function hold(): { release(): void; opened: Promise<void> } {
  let release = (): void => {}
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  return { release, opened }
}
