import type { JsonValue, Workflow, WorkflowGraph } from '@infinia/v2-protocol'

import { isPlainObject } from './model.js'

/**
 * The stored workflow record (card W6〔2026-12-15 补〕): moved out of
 * `runner-service.ts` (500-line rule) so the `description` field
 * (ui-workflow R18 说明随保存写回) could be added. The record is the S-15
 * Workflow shape verbatim; empty descriptions store as absent so list rows
 * render the R1「—」placeholder.
 */

/** The empty-canvas graph stored when `createWorkflow` receives no graph. */
export const EMPTY_GRAPH: WorkflowGraph = { nodes: [], edges: [] }

/** One stored workflow resource (the S-15 Workflow shape verbatim). */
export interface StoredWorkflow {
  id: string
  name: string
  /** Absent when never set or written as empty string (ui-workflow R1). */
  description?: string | undefined
  graph: WorkflowGraph
  createdAt: string
  updatedAt: string
}

/**
 * The body `description` as it is stored: absent and empty-string inputs both
 * store as absent (the list placeholder), anything else keeps its text.
 */
export function normalizeWorkflowDescription(description: string | undefined): string | undefined {
  return description === undefined || description === '' ? undefined : description
}

/** Spread form of the stored description — keeps the key out when absent. */
export function storedDescription(description: string | undefined): { description: string } | Record<string, never> {
  const normalized = normalizeWorkflowDescription(description)
  return normalized === undefined ? {} : { description: normalized }
}

/**
 * Lenient read-back of a stored workflow record: `graph` was schema-validated
 * when stored (the cast restores the shape) and legacy records carry no
 * `description`. Anything unreadable is `null` (skipped by the list).
 */
export function decodeWorkflow(raw: JsonValue | null): Workflow | null {
  if (!isPlainObject(raw)) return null
  const { id, name, description, graph, createdAt, updatedAt } = raw
  if (typeof id !== 'string' || typeof name !== 'string') return null
  if (typeof createdAt !== 'string' || typeof updatedAt !== 'string') return null
  return {
    id,
    name,
    ...(typeof description === 'string' ? storedDescription(description) : {}),
    graph: (graph ?? EMPTY_GRAPH) as WorkflowGraph,
    createdAt,
    updatedAt,
  }
}
