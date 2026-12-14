import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { makeRecord, newRig, TWO_STEP } from './engine-rig.js'
import type { Tool } from '../tools/types.js'

// S-10 R25〔2026-12-14 补〕, card W1: spec examples E2 (embedded replacement +
// literal concatenation), E3 (escape and bare closing brace) and E4 (whole-
// string replacement keeps the JSON type) each get a direct engine-level test
// — the real engine compiles, runs the plan and a fake tool receives the
// rendered params. The parser in isolation is template.test.ts's subject.

describe('engine — template spec examples (S-10 R25)', () => {
  it('E2: an embedded replacement stringifies and concatenates with literals', async () => {
    const { engine, runStore, sink } = newRig()
    const graph = {
      ...TWO_STEP,
      nodes: TWO_STEP.nodes.map((node) =>
        node.id === 'save'
          ? { ...node, params: { path: 'copy.md', content: '# Report\n{{nodes.read.output.content}}\n(end)' } }
          : node,
      ),
    }
    const record = await makeRecord(runStore, graph, { input: { path: 'a.md' } })
    await engine.execute(record)

    expect((await runStore.fold(record.id))?.status).toBe('completed')
    // First line `# Report`, then the upstream file content, last line `(end)`.
    expect(sink.writes).toEqual([{ path: 'copy.md', content: '# Report\nA CONTENT\n(end)' }])
  })

  it('E3: an escaped opening brace renders literally and a bare closing brace stays text', async () => {
    const { engine, runStore } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        // The JS literal carries the JSON source's `\\{{`: the param value is
        // `\{{ not a ref }} and }} stays`.
        { id: 't', type: 'tool', tool: 'needs-string', params: { text: '\\{{ not a ref }} and }} stays' } },
      ],
      edges: [{ from: 'start', to: 't' }],
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    // `\{{` renders as literal `{{`; the bare `}}` is plain text.
    expect(fold?.steps.get('t')?.output).toEqual({ echo: '{{ not a ref }} and }} stays' })
  })

  it('E4: a whole-string replacement keeps the number type of the run input', async () => {
    const seen: unknown[] = []
    const capture: Tool<{ count: number }> = {
      name: 'capture-count',
      description: 'records the numeric count it received',
      inputSchema: z.object({ count: z.number() }),
      capability: { effect: 'read', scope: 'workspace' },
      execute: (input) => {
        seen.push(input.count)
        return Promise.resolve({ ok: true, output: { received: input.count } })
      },
    }
    const { engine, runStore } = newRig({ extraTools: [capture] })
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [{ id: 'limit', type: 'number', label: '上限', required: true }] },
        { id: 't', type: 'tool', tool: 'capture-count', params: { count: '{{input.limit}}' } },
      ],
      edges: [{ from: 'start', to: 't' }],
    }
    const record = await makeRecord(runStore, graph, { input: { limit: 5 } })
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    // The tool received the number 5, not the string "5" — no VALIDATION error.
    expect(seen).toEqual([5])
    expect(fold?.steps.get('t')?.output).toEqual({ received: 5 })
  })
})
