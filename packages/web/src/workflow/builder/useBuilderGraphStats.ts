/*
 * Derived graph stats of the builder (card E2): the non-note node count the
 * toolbar subtitle shows, the missing-input / parallel-root chip counts, the
 * empty-state facts, and the "has an executable node" gate of the test-run
 * button. Pure reads over the document and the catalog.
 */
import { useMemo } from 'react'

import type { EditorDocumentData } from '../canvas/document.js'
import type { CatalogTool } from './contracts.js'
import { missingRequiredCount } from './model.js'

export interface BuilderGraphStats {
  /** Non-note node count (the toolbar subtitle's N). */
  nodeCount: number
  /** Nodes with at least one missing required input (chip + gate). */
  missingIds: string[]
  /** Non-start nodes without an incoming edge (the parallel chip). */
  parallelRoots: number
  hasStart: boolean
  /** Only the start node is on the canvas (the empty-state overlay). */
  startOnly: boolean
  /** False when the graph has no executable node (tool/llm). */
  hasExecutable: boolean
}

export function useBuilderGraphStats(doc: EditorDocumentData | null, catalog: readonly CatalogTool[]): BuilderGraphStats {
  return useMemo<BuilderGraphStats>(() => {
    if (doc === null) {
      return { nodeCount: 0, missingIds: [], parallelRoots: 0, hasStart: false, startOnly: false, hasExecutable: false }
    }
    const nodes = doc.graph.nodes
    const targets = new Set(doc.graph.edges.map((edge) => edge.to))
    let nodeCount = 0
    let parallelRoots = 0
    let hasStart = false
    let hasExecutable = false
    const missingIds: string[] = []
    for (const node of nodes) {
      if (node.type !== 'note') nodeCount += 1
      if (node.type === 'start') hasStart = true
      if (node.type === 'tool' || node.type === 'llm') hasExecutable = true
      if (missingRequiredCount(node, catalog) > 0) missingIds.push(node.id)
      if (node.type !== 'start' && node.type !== 'note' && !targets.has(node.id)) parallelRoots += 1
    }
    return {
      nodeCount,
      missingIds,
      parallelRoots,
      hasStart,
      startOnly: hasStart && nodes.length === 1,
      hasExecutable,
    }
  }, [doc, catalog])
}
