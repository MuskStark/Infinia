import type { Event } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { makeRecord, newRig } from './engine-rig.js'
import type { Tool, ToolContext } from '../tools/types.js'

/**
 * The run's model-spend frames (S-10 R22〔2026-12-13 补〕): a tool executing
 * inside a run reports the model requests it caused that no session log
 * records through `ToolContext.reportUsage`; the engine appends one
 * `run.usage` frame to the run log per report, before the step's completed
 * frame. Session-side tool contexts carry no reporter (their spend already
 * rides the session log), so the rig's plain tools never emit one.
 */

const SPEND_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'spend', type: 'tool', tool: 'spend-once', params: { path: 'a.md' } },
  ],
  edges: [{ from: 'start', to: 'spend' }],
}

/** A fake model-spending tool: reports the usage it would have been billed. */
function spendOnce(usage: { inputTokens: number; outputTokens: number; modelId?: string }): Tool<{ path: string }> {
  return {
    name: 'spend-once',
    description: 'reports one model request worth of usage',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: (input, ctx: ToolContext) => {
      ctx.reportUsage?.(usage)
      return Promise.resolve({ ok: true, output: { content: input.path } })
    },
  }
}

async function framesOf(runId: string, rig: ReturnType<typeof newRig>): Promise<Event[]> {
  const stored = await rig.runStore.frames(runId)
  return stored.filter((frame) => frame.type === 'run.usage')
}

describe('engine — run.usage frames (S-10 R22)', () => {
  it('appends one run.usage frame per report, before the step completes', async () => {
    const rig = newRig({ extraTools: [spendOnce({ inputTokens: 120, outputTokens: 45 })] })
    const record = await makeRecord(rig.runStore, SPEND_GRAPH)
    await rig.engine.execute(record)

    const usages = await framesOf(record.id, rig)
    expect(usages).toEqual([
      expect.objectContaining({
        type: 'run.usage',
        sessionId: record.id,
        turnId: null,
        payload: { runId: record.id, inputTokens: 120, outputTokens: 45 },
      }),
    ])
    // The frame lands after the step started and before its completed frame
    // (the request ends while the step is still running).
    const order = rig.frames.map((frame) => frame.type)
    expect(order.indexOf('run.usage')).toBeGreaterThan(order.indexOf('run.step.updated'))
    expect(order.indexOf('run.usage')).toBeLessThan(order.lastIndexOf('run.step.updated'))
    expect(order).toContain('run.updated')
  })

  it('carries the model attribution the reporter hands over', async () => {
    const rig = newRig({ extraTools: [spendOnce({ inputTokens: 5, outputTokens: 1, modelId: 'm-alpha' })] })
    const record = await makeRecord(rig.runStore, SPEND_GRAPH)
    await rig.engine.execute(record)

    const usages = await framesOf(record.id, rig)
    expect(usages[0]?.payload).toMatchObject({ runId: record.id, inputTokens: 5, outputTokens: 1, modelId: 'm-alpha' })
  })

  it('records multiple requests as multiple frames in report order', async () => {
    let reported = 0
    const multi: Tool<{ path: string }> = {
      name: 'spend-once',
      description: 'reports two model requests',
      inputSchema: z.object({ path: z.string() }),
      capability: { effect: 'read', scope: 'workspace' },
      execute: (_input, ctx: ToolContext) => {
        for (const tokens of [10, 20]) {
          reported += 1
          ctx.reportUsage?.({ inputTokens: tokens, outputTokens: 1 })
        }
        return Promise.resolve({ ok: true, output: { done: true } })
      },
    }
    const rig = newRig({ extraTools: [multi] })
    const record = await makeRecord(rig.runStore, SPEND_GRAPH)
    await rig.engine.execute(record)

    const usages = await framesOf(record.id, rig)
    expect(usages.map((frame) => (frame.payload as { inputTokens: number }).inputTokens)).toEqual([10, 20])
    expect(reported).toBe(2)
  })
})
