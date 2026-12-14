import { describe, expect, it } from 'vitest'

import { z } from 'zod'

import { createParallelJudge } from './parallel-judge.js'
import type { Tool, ToolResult } from '../tools/index.js'
import { ToolRegistry } from '../tools/index.js'

function probe(): Tool<{ key: string }> {
  return {
    name: 'probe',
    description: 'reads a composite key',
    inputSchema: z.strictObject({ key: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    decisionKey: 'command',
    concurrentSafe: () => true,
    execute: async (): Promise<ToolResult> => ({ ok: true, output: null }),
    target: (input) => input.key,
  }
}

describe('parallel judge on composite command keys (S-03 R9 / S-01 R38)', () => {
  it('R38(c): a subcommand denied by rule is never judged parallel-safe', () => {
    const registry = new ToolRegistry()
    registry.register(probe())
    const judge = createParallelJudge({
      registry,
      hooks: undefined,
      sandbox: () => 'workspace-write',
      policy: () => 'on-request',
      rules: () => [{ tool: 'probe', match: 'rm -rf x', decision: 'deny' as const }],
    })
    expect(judge({ callId: 'c', name: 'probe', arguments: { key: 'cat a && rm -rf x' } })).toBe(false)
    expect(judge({ callId: 'c', name: 'probe', arguments: { key: 'cat a && cat b' } })).toBe(true)
  })
})
