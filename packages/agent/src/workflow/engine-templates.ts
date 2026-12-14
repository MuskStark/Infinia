import type { WorkflowTemplate } from '@infinia/v2-protocol'

/**
 * Built-in workflow templates served by `WorkflowService.listWorkflowTemplates`
 * (R2.8: 模板新写, ≥3, 含一个条件分支演示). Written fresh for S-10; they
 * reference the S-02 built-in tools and compile against any catalog that
 * registers `read-file`/`write-file`.
 */
export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: 'tpl-copy-note',
    name: 'File copy with a note',
    description: 'Reads one input file and writes its content to copy.md (two-step result passing).',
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
          params: { path: 'copy.md', content: '{{nodes.read.output.content}}' },
        },
        { id: 'memo', type: 'note', text: 'The original stays untouched; edit the target path in save.' },
      ],
      edges: [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'save' },
      ],
    },
  },
  {
    id: 'tpl-size-gate',
    name: 'Threshold branch',
    description: 'Compares a file with a numeric threshold and writes big.txt or small.txt (condition demo).',
    graph: {
      nodes: [
        {
          id: 'start',
          type: 'start',
          inputs: [
            { id: 'path', type: 'string', label: 'File to measure', required: true },
            { id: 'threshold', type: 'number', label: 'Threshold', required: true },
          ],
        },
        { id: 'read', type: 'tool', tool: 'read-file', params: { path: '{{input.path}}' } },
        {
          id: 'gate',
          type: 'condition',
          expr: { left: '{{nodes.read.output.content}}', op: 'gt', right: '{{input.threshold}}' },
        },
        { id: 'big', type: 'tool', tool: 'write-file', params: { path: 'big.txt', content: 'over' } },
        { id: 'small', type: 'tool', tool: 'write-file', params: { path: 'small.txt', content: 'under' } },
      ],
      edges: [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'gate' },
        { from: 'gate', fromPort: 'then', to: 'big' },
        { from: 'gate', fromPort: 'else', to: 'small' },
      ],
    },
  },
  {
    id: 'tpl-parallel-digest',
    name: 'Parallel digest',
    description: 'Reads two files concurrently and joins both contents into digest.md.',
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'a', type: 'tool', tool: 'read-file', params: { path: 'a.txt' } },
        { id: 'b', type: 'tool', tool: 'read-file', params: { path: 'b.txt' } },
        {
          id: 'join',
          type: 'tool',
          tool: 'write-file',
          params: { path: 'digest.md', content: '{{nodes.a.output.content}}\n{{nodes.b.output.content}}' },
        },
      ],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'start', to: 'b' },
        { from: 'a', to: 'join' },
        { from: 'b', to: 'join' },
      ],
    },
  },
]
