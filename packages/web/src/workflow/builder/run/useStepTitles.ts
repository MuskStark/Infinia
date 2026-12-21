/*
 * Step titles (card E4): a step id equals its node id (S-10), so the panel
 * titles a step from the workflow graph — the node's `label` when the author
 * set one, otherwise the tool node's display name (its catalog title when
 * the builder documents it, else the tool name) or the kind name. The hook
 * keeps one lookup per graph identity, so a live refold does not rebuild it.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workflow, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool } from '../contracts.js'

const KIND_KEYS: Record<WorkflowGraphNode['type'], 'app.workflow.builder.run.kind.start' | 'app.workflow.builder.run.kind.tool' | 'app.workflow.builder.run.kind.condition' | 'app.workflow.builder.run.kind.llm' | 'app.workflow.builder.run.kind.note'> = {
  start: 'app.workflow.builder.run.kind.start',
  tool: 'app.workflow.builder.run.kind.tool',
  condition: 'app.workflow.builder.run.kind.condition',
  llm: 'app.workflow.builder.run.kind.llm',
  note: 'app.workflow.builder.run.kind.note',
}

/** `node.label` wins; a `tool` node falls back to its tool name, others to the kind name. */
export function nodeTitleOf(node: WorkflowGraphNode, catalog: readonly CatalogTool[], t: (key: string) => string): string {
  if (node.label !== undefined && node.label !== '') return node.label
  if (node.type === 'tool') return catalog.find((tool) => tool.name === node.tool)?.title ?? node.tool
  return t(KIND_KEYS[node.type])
}

/** `(stepId) => title` over the workflow graph; unknown ids keep their id. */
export function useStepTitles(workflow: Workflow, catalog: readonly CatalogTool[]): (stepId: string) => string {
  const { t } = useTranslation()
  return useMemo(() => {
    const titles = new Map<string, string>()
    for (const node of workflow.graph.nodes) titles.set(node.id, nodeTitleOf(node, catalog, t))
    return (stepId: string): string => titles.get(stepId) ?? stepId
  }, [workflow, catalog, t])
}
