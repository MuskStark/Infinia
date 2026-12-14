import { describe, expect, it } from 'vitest'

import { ToolRegistry } from '../registry.js'
import { createFileTools, registerFileTools } from './index.js'

/**
 * Capability gate for card R1.9: the declared capabilities must equal the
 * builtin.md 清单 lines, which seed the plan §3.4 判定表 (S-02 R14 — a gate
 * test asserts the snapshot).
 */
describe('file tools batch', () => {
  it('declares the builtin.md capability for every tool (S-02 R14)', () => {
    const registry = new ToolRegistry()
    registerFileTools(registry)

    const capabilities = Object.fromEntries(
      registry.snapshot().map((entry) => [entry.name, entry.capability]),
    )
    expect(capabilities).toEqual({
      'edit-file': { effect: 'write', scope: 'workspace' },
      'list-dir': { effect: 'read', scope: 'workspace' },
      'read-file': { effect: 'read', scope: 'workspace' },
      search: { effect: 'read', scope: 'workspace' },
      'write-file': { effect: 'write', scope: 'workspace' },
    })
  })

  it('registers exactly the five batch-one tools under legal names', () => {
    const tools = createFileTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'edit-file',
      'list-dir',
      'read-file',
      'search',
      'write-file',
    ])
    expect(tools.every((tool) => /^[a-z][a-z0-9-]{0,63}$/.test(tool.name))).toBe(true)
    expect(tools.every((tool) => tool.description.length > 0 && /^[A-Z]/.test(tool.description))).toBe(true)
    expect(registerFileTools).toBeTypeOf('function')
  })

  it('produces freshly-built tool instances on each call', () => {
    const first = createFileTools()
    const second = createFileTools()
    expect(first).not.toBe(second)
    expect(first.map((tool) => tool.name)).toEqual(second.map((tool) => tool.name))
  })
})
