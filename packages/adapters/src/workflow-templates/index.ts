import type { WorkflowTemplate, WorkflowGraph } from '@infinia/v2-protocol'

/**
 * The three shipped workflow templates (card R2.8c, spec S-10; plan R2.8
 * "模板新写，至少 3 个，含一个条件分支演示"). Written fresh for this card —
 * they reference only the S-02 batch-one file tools, so they compile and run
 * on any host that registers `read-file`/`write-file`. An inline module (not
 * JSON assets) so `tsc -b` carries them in the adapters artifact the same way
 * the model catalog is; `GET /workflows/templates` serves them through the
 * composition root's `WorkflowServiceDeps.templates`.
 */

/** Two sequential steps with result passing: read a file, write a summary. */
const summarizeFile: WorkflowTemplate = {
  id: 'tpl-summarize-file',
  name: 'Summarize a file',
  description: 'Reads one input file and writes summary.md with a header and the full content (two-step result passing).',
  graph: {
    nodes: [
      {
        id: 'start',
        type: 'start',
        inputs: [{ id: 'path', type: 'string', label: 'Source file', required: true }],
      },
      { id: 'read', type: 'tool', tool: 'read-file', params: { path: '{{input.path}}' } },
      {
        id: 'save',
        type: 'tool',
        tool: 'write-file',
        params: {
          path: 'summary.md',
          content: '# Summary\n\nSource: {{input.path}}\n\n{{nodes.read.output.content}}',
        },
      },
    ],
    edges: [
      { from: 'start', to: 'read' },
      { from: 'read', to: 'save' },
    ],
  },
}

/** A condition on an input field that picks exactly one of two write paths. */
const routeByMode: WorkflowTemplate = {
  id: 'tpl-route-by-mode',
  name: 'Strict or quick report',
  description:
    'Reads a file and branches on the input mode: strict writes strict-report.md, anything else writes quick-note.md.',
  graph: {
    nodes: [
      {
        id: 'start',
        type: 'start',
        inputs: [
          { id: 'path', type: 'string', label: 'Source file', required: true },
          {
            id: 'mode',
            type: 'choice',
            label: 'Report mode',
            required: true,
            options: [
              { value: 'strict', label: 'Strict' },
              { value: 'quick', label: 'Quick' },
            ],
          },
        ],
      },
      { id: 'read', type: 'tool', tool: 'read-file', params: { path: '{{input.path}}' } },
      {
        id: 'gate',
        type: 'condition',
        expr: { left: '{{input.mode}}', op: 'eq', right: 'strict' },
      },
      {
        id: 'strict-report',
        type: 'tool',
        tool: 'write-file',
        params: { path: 'strict-report.md', content: '{{nodes.read.output.content}}' },
      },
      {
        id: 'quick-note',
        type: 'tool',
        tool: 'write-file',
        params: { path: 'quick-note.md', content: '{{nodes.read.output.content}}' },
      },
    ],
    edges: [
      { from: 'start', to: 'read' },
      { from: 'read', to: 'gate' },
      { from: 'gate', fromPort: 'then', to: 'strict-report' },
      { from: 'gate', fromPort: 'else', to: 'quick-note' },
    ],
  },
}

/** Three parallel reads joining into one digest file. */
const fanInDigest: WorkflowTemplate = {
  id: 'tpl-fan-in-digest',
  name: 'Three-file digest',
  description:
    'Reads a.txt, b.txt and c.txt concurrently and joins all three contents into digest.md (multi-branch fan-in).',
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [] },
      { id: 'a', type: 'tool', tool: 'read-file', params: { path: 'a.txt' } },
      { id: 'b', type: 'tool', tool: 'read-file', params: { path: 'b.txt' } },
      { id: 'c', type: 'tool', tool: 'read-file', params: { path: 'c.txt' } },
      {
        id: 'join',
        type: 'tool',
        tool: 'write-file',
        params: {
          path: 'digest.md',
          content: '## a\n{{nodes.a.output.content}}\n## b\n{{nodes.b.output.content}}\n## c\n{{nodes.c.output.content}}',
        },
      },
    ],
    edges: [
      { from: 'start', to: 'a' },
      { from: 'start', to: 'b' },
      { from: 'start', to: 'c' },
      { from: 'a', to: 'join' },
      { from: 'b', to: 'join' },
      { from: 'c', to: 'join' },
    ],
  },
}

/** Order is the served order of `GET /workflows/templates` (paginated stable). */
const TEMPLATES: readonly WorkflowTemplate[] = [summarizeFile, routeByMode, fanInDigest]

/** The shipped template catalog for the composition root's `WorkflowService`. */
export const WORKFLOW_TEMPLATE_CATALOG: readonly WorkflowTemplate[] = TEMPLATES

/** The template graphs, exported for hosts that only need the graphs (tests). */
export function workflowTemplateGraphs(): readonly WorkflowGraph[] {
  return TEMPLATES.map((template) => template.graph)
}
