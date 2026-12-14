import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import type { ChatTool } from '@infinia/v2-protocol'

import { InvalidToolNameError, RegistryConflict, ToolRegistry, snapshotToChatTools } from './registry.js'
import type { CatalogEntry } from './registry.js'
import type { Tool } from './types.js'

function namedTool(name: string, description: string): Tool<{ path: string }> {
  return {
    name,
    description,
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input) {
      return { ok: true, output: { path: input.path } }
    },
  }
}

describe('ToolRegistry', () => {
  // Spec S-02 E1: registration and snapshot (positive).
  it('E1: snapshot is sorted by name and carries capability and a JSON Schema', () => {
    const registry = new ToolRegistry()
    registry.register(namedTool('write-file', 'Write a text file.'))
    registry.register(namedTool('read-file', 'Read a text file.'))

    const snapshot = registry.snapshot()
    expect(snapshot.map((entry) => entry.name)).toEqual(['read-file', 'write-file'])
    const read: CatalogEntry | undefined = snapshot[0]
    expect(read).toBeDefined()
    expect(read?.description).toBe('Read a text file.')
    expect(read?.capability).toEqual({ effect: 'read', scope: 'workspace' })
    // parameters is the inputSchema converted to JSON Schema.
    expect((read?.parameters as { type?: string }).type).toBe('object')
    expect((read?.parameters as { properties?: { path?: { type?: string } } }).properties?.path?.type).toBe('string')
  })

  // Spec S-02 E2: duplicate registration (error) — original entry unchanged.
  it('E2: re-registering the same name throws RegistryConflict and keeps the original', () => {
    const registry = new ToolRegistry()
    registry.register(namedTool('read-file', 'original description'))
    expect(() => registry.register(namedTool('read-file', 'other description'))).toThrow(RegistryConflict)
    const snapshot = registry.snapshot()
    expect(snapshot).toHaveLength(1)
    expect(snapshot[0]?.description).toBe('original description')
    expect(registry.get('read-file')?.description).toBe('original description')
  })

  it('unregister drops the entry and re-registration becomes possible (S-07 E4/E15)', () => {
    const registry = new ToolRegistry()
    registry.register(namedTool('mcp__m-1__echo', 'first'))
    expect(registry.unregister('mcp__m-1__echo')).toBe(true)
    expect(registry.get('mcp__m-1__echo')).toBeUndefined()
    expect(registry.snapshot()).toHaveLength(0)
    registry.register(namedTool('mcp__m-1__echo', 'second'))
    expect(registry.get('mcp__m-1__echo')?.description).toBe('second')
    expect(registry.unregister('never-registered')).toBe(false)
  })

  // Spec S-02 R1: tool name grammar for built-ins and MCP projections.
  it('rejects names outside the S-02 R1 grammar with InvalidToolNameError', () => {
    const registry = new ToolRegistry()
    expect(() => registry.register(namedTool('Read-File', 'x'))).toThrow(InvalidToolNameError)
    expect(() => registry.register(namedTool('0lead', 'x'))).toThrow(InvalidToolNameError)
    expect(() => registry.register(namedTool('a'.repeat(65), 'x'))).toThrow(InvalidToolNameError)
    expect(() => registry.register(namedTool('mcp__SRV1__echo', 'x'))).toThrow(InvalidToolNameError)
    expect(() => registry.register(namedTool('mcp__srv1__echo!', 'x'))).toThrow(InvalidToolNameError)
  })

  it('accepts built-in and MCP projection names (S-02 R1, E13)', () => {
    const registry = new ToolRegistry()
    registry.register(namedTool('mcp__srv1__echo', 'Echo via MCP.'))
    registry.register(namedTool('a'.repeat(64), 'Longest legal built-in name.'))
    expect(registry.get('mcp__srv1__echo')?.name).toBe('mcp__srv1__echo')
  })

  // Spec S-02 E13: MCP projection sorted lexicographically before read-file.
  it('E13: mcp__srv1__echo sorts before read-file', () => {
    const registry = new ToolRegistry()
    registry.register(namedTool('read-file', 'Read a text file.'))
    registry.register(namedTool('mcp__srv1__echo', 'Echo via MCP.'))
    expect(registry.snapshot().map((entry) => entry.name)).toEqual(['mcp__srv1__echo', 'read-file'])
  })

  it('get misses read as undefined', () => {
    const registry = new ToolRegistry()
    expect(registry.get('nope')).toBeUndefined()
  })

  // Spec S-02 R2: the model-facing list only carries name/description/parameters.
  it('snapshotToChatTools projects name/description/parameters only', () => {
    const registry = new ToolRegistry()
    registry.register(namedTool('read-file', 'Read a text file.'))
    const tools: ChatTool[] = snapshotToChatTools(registry.snapshot())
    expect(tools).toHaveLength(1)
    expect(tools[0]).toEqual({
      name: 'read-file',
      description: 'Read a text file.',
      parameters: expect.any(Object),
    })
    expect(Object.keys(tools[0] ?? {}).sort()).toEqual(['description', 'name', 'parameters'])
  })
})
