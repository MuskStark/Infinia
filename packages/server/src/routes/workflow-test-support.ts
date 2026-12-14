import type { Run, Workflow, WorkflowGraph, WorkflowTemplateList } from '@infinia/v2-protocol'

/**
 * Test-only shared fixtures for the workflow route contract tests. Pure — no
 * test framework imports, mirroring `session-test-support.ts`.
 */

/**
 * A minimal shape-valid workflow graph (S-10 §图模型): one `start` node with a
 * single string run-input field and zero edges. A fresh object per call so
 * tests never share mutable fixture state.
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

/** The valid graph every route payload and resource fixture carries. */
export const GRAPH = validGraph()

/** The seeded workflow resource (`w_1`, 周报生成). */
export function workflow(id = 'w_1'): Workflow {
  return {
    id,
    name: '周报生成',
    description: '每周生成周报',
    graph: GRAPH,
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  }
}

/** A seeded run resource; `overrides` patch individual fields. */
export function run(id = 'r_1', overrides: Partial<Run> = {}): Run {
  return {
    id,
    workflowId: 'w_1',
    status: 'running',
    sandbox: 'workspace-write',
    trigger: 'manual',
    input: { topic: '周报' },
    steps: [{ stepId: 'read', status: 'completed', output: { ok: true } }],
    startedAt: '2026-12-01T08:00:00Z',
    ...overrides,
  }
}

/** The single seeded template (`tpl_1`). */
export const TEMPLATE_LIST: WorkflowTemplateList = {
  items: [{ id: 'tpl_1', name: '模板', description: '说明', graph: GRAPH }],
  nextCursor: null,
}
