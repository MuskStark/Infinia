/*
 * Adding nodes (card E2): one entry point for the palette's click /
 * double-click and the canvas drop. Position: the drop point, or right of
 * the selected node (`nextPosition`), or the grid. A tool node's `params`
 * are seeded with each required schema param's default or a typed empty; the
 * id scheme is `canvas/operations.ts`'s. When a connectable node is
 * selected, the new node is auto-connected from it (refusals ignored).
 * Everything composes into ONE document, so the shell's single replace is
 * one history step. Blocked while a run is active.
 */
import type { JsonValue, WorkflowGraphPosition } from '@infinia/v2-protocol'
import { useCallback } from 'react'

import type { EditorDocumentData } from '../canvas/document.js'
import { addEdge, addNode, updateNode, type NodeKind } from '../canvas/operations.js'
import type { AddableKind, CatalogTool } from './contracts.js'
import { defaultPortOf, nextOrder, nextPosition, requiredParams } from './model.js'

export interface AddNodeCallbacks {
  /** Null while the workflow still loads; adding is a no-op then. */
  doc: EditorDocumentData | null
  selectedIds: readonly string[]
  catalog: readonly CatalogTool[]
  runActive: boolean
  /** The single history step (the shell's replace). */
  apply(next: EditorDocumentData): void
  /** Select the new node, open its panel, close the palette. */
  onAdded(id: string): void
  /** The blocked-while-running notice. */
  onBlocked(): void
}

/** `properties[name].default` else a typed empty value. */
function seededValue(prop: Record<string, unknown> | undefined): JsonValue {
  const type = typeof prop?.type === 'string' ? prop.type : 'string'
  if (prop !== undefined && 'default' in prop && prop.default !== undefined) {
    return prop.default as JsonValue
  }
  switch (type) {
    case 'array':
      return []
    case 'object':
      return {}
    case 'boolean':
      return false
    case 'number':
    case 'integer':
      return 0
    default:
      return ''
  }
}

/** Each required schema param seeded with its default or a typed empty. */
export function seededParams(schema: Record<string, unknown> | null): Record<string, JsonValue> {
  const params: Record<string, JsonValue> = {}
  for (const name of requiredParams(schema)) {
    const properties = schema?.properties
    const prop =
      typeof properties === 'object' && properties !== null
        ? (properties as Record<string, Record<string, unknown>>)[name]
        : undefined
    params[name] = seededValue(prop)
  }
  return params
}

/** The graph kind a palette item adds. */
function kindOf(addable: AddableKind): NodeKind {
  if (addable === 'llm' || addable === 'condition' || addable === 'note') return addable
  return 'tool'
}

/** Returns the add-item callback (stable per deps object identity). */
export function useAddNode(deps: AddNodeCallbacks): (addable: AddableKind, position?: WorkflowGraphPosition) => void {
  return useCallback(
    (addable, position) => {
      if (deps.runActive) {
        deps.onBlocked()
        return
      }
      const current = deps.doc
      if (current === null) return
      const at =
        position ?? nextPosition(current, nextOrder(current), deps.selectedIds[0] ?? null)
      const added = addNode(current, kindOf(addable), at)
      if (added.error !== undefined) return
      const newId = added.doc.graph.nodes.find((node) => !current.graph.nodes.some((existing) => existing.id === node.id))?.id
      if (newId === undefined) return

      let next = added.doc
      // A palette tool carries its name and its seeded required params.
      if (typeof addable === 'object') {
        const tool = deps.catalog.find((entry) => entry.name === addable.tool)
        const params = seededParams(tool?.schema ?? null)
        next = updateNode(next, newId, { tool: addable.tool, params }).doc
      }

      // Auto-connect from the selected node (refusal → nothing).
      const selectedId = deps.selectedIds[0]
      if (selectedId !== undefined && selectedId !== newId) {
        const port = defaultPortOf(selectedId, next)
        next = addEdge(next, selectedId, port, newId).doc
      }

      deps.apply(next)
      deps.onAdded(newId)
    },
    [deps],
  )
}
