import { z } from 'zod'
import { describe, expect, it } from 'vitest'

import { ToolRegistry } from '../tools/registry.js'
import type { Tool, ToolContext, ToolResult } from '../tools/types.js'

import { workflowToolCatalog } from './tool-catalog.js'
import { WorkflowToolInputSchema } from './workflow-tool.js'

// ui-workflow R18 工具 (card W6): the catalog a workflow `tool` node's dropdown
// lists — the registry the engine resolves node tool names against, minus the
// `workflow` tool itself and minus tools whose input schema is not an object.

function fakeTool<I>(name: string, inputSchema: z.ZodType<I>): Tool<I> {
  return {
    name,
    description: `description of ${name}`,
    inputSchema,
    capability: { effect: 'read', scope: 'workspace' },
    async execute(_input: I, _ctx: ToolContext): Promise<ToolResult> {
      return { ok: true, output: null }
    },
  }
}

describe('workflowToolCatalog', () => {
  it('lists every registered object-schema tool with name, description and JSON schema', () => {
    const registry = new ToolRegistry()
    registry.register(fakeTool('run-command', z.object({ command: z.string() })))
    registry.register(fakeTool('read-file', z.object({ path: z.string() })))

    const catalog = workflowToolCatalog(registry)

    // Sorted by name (the registry snapshot's lexicographic order).
    expect(catalog.map((entry) => entry.name)).toEqual(['read-file', 'run-command'])
    const readFile = catalog[0]!
    expect(readFile.description).toBe('description of read-file')
    expect(readFile.inputSchema).toEqual(z.toJSONSchema(z.object({ path: z.string() })))
  })

  it('leaves out tools whose input schema is not of type object (R18 只列输入 schema 为对象的工具)', () => {
    const registry = new ToolRegistry()
    registry.register(fakeTool('flat-tool', z.string()))
    registry.register(fakeTool('kept-tool', z.strictObject({ keep: z.boolean() })))

    const catalog = workflowToolCatalog(registry)

    expect(catalog.map((entry) => entry.name)).toEqual(['kept-tool'])
  })

  it('never lists the `workflow` tool itself (graphs naming it fail compilation, WORKFLOW_TOOL)', () => {
    const registry = new ToolRegistry()
    registry.register(fakeTool('workflow', WorkflowToolInputSchema))
    registry.register(fakeTool('read-file', z.object({ path: z.string() })))

    const catalog = workflowToolCatalog(registry)

    expect(catalog.map((entry) => entry.name)).toEqual(['read-file'])
  })

  it('answers an empty catalog for an empty registry', () => {
    expect(workflowToolCatalog(new ToolRegistry())).toEqual([])
  })
})
