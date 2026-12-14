import type { WorkflowGraph } from './workflow-graph.js'

/**
 * Test-only shared fixtures for the HTTP contract schemas. Pure — no test
 * framework imports, so every `*.test.ts` file can use it without pulling
 * vitest in.
 */

/**
 * A minimal shape-valid graph (S-10 §图模型): one `start` node with a single
 * string run-input field and zero edges. Semantic rules (single start,
 * reachability, acyclicity) stay compile-time, so an empty edge list is fine.
 */
export function validGraph(): WorkflowGraph {
  return {
    nodes: [
      {
        id: 'start',
        type: 'start',
        inputs: [{ id: 'path', type: 'string', label: '文件', required: true }],
      },
    ],
    edges: [],
  }
}
