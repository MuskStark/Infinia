/*
 * The inspector tests' harness: the i18n bundle gets this card's segment
 * merged into zh (the app merges it through E2's aggregator; tests do it
 * directly), and every render is wrapped with the platform seam and the
 * toast/dialog hosts the body components resolve — the same world the app's
 * App.tsx mounts above the builder.
 */
import { useMemo, type ReactNode } from 'react'
import i18next from 'i18next'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { WorkflowGraph, WorkflowGraphEdge, WorkflowGraphNode } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import inspectorZh from '../../../i18n/locales/segments/workflowBuilderInspector-zh.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { createFakePlatform } from '../../../test/fakePlatform.js'
import type { CatalogTool } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

export async function initInspectorI18n(): Promise<void> {
  await initI18n()
  i18next.addResourceBundle('zh', 'translation', inspectorZh, true, true)
}

/** The stub Radix Switch measures through (jsdom lacks a ResizeObserver). */
export function stubResizeObserver(): void {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
}

export function InspectorWorld({ children }: { children: ReactNode }): ReactNode {
  const platform = useMemo(() => createFakePlatform(), [])
  return (
    <PlatformProvider platform={platform}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>{children}</DialogHost>
      </ToastHost>
    </PlatformProvider>
  )
}

export function docOf(nodes: WorkflowGraphNode[], edges: WorkflowGraphEdge[] = []): EditorDocumentData {
  const graph: WorkflowGraph = { nodes, edges }
  return { name: '周报', graph }
}

/** The catalog the tool-node tests use: one schema'd tool, one bare tool. */
export const CATALOG: CatalogTool[] = [
  {
    name: 'read-report',
    description: 'Read a report file and return its summary.',
    category: 'files',
    schema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'The report path' },
        count: { type: 'number', minimum: 1, maximum: 10 },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        retry: { type: 'boolean' },
        meta: { type: 'object' },
        tags: { type: 'array' },
      },
    },
  },
  { name: 'write-file', description: 'Write a file.', category: 'files', schema: null },
]
