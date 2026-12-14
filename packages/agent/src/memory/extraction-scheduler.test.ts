import { describe, expect, it, vi } from 'vitest'

import { MemoryExtractionScheduler } from './extraction-scheduler.js'
import type { ExtractedFact, MemoryExtractorPort } from './extraction.js'

/** specs/memory/SPEC.md R11 + examples E21–E23 (card C29). */

interface World {
  calls: { prompts: string[]; stored: Array<{ facts: readonly ExtractedFact[]; scope: string; sessionId: string }>; transcripts: Array<{ sessionId: string; turnId: string }> }
  /** Resolve the pending `summarize` calls one by one (tests drive completion). */
  settleNext(answer: string): void
  scheduler: MemoryExtractionScheduler
}

function world(options: {
  autoExtract?: boolean
  autoExtractScope?: 'project' | 'global'
  transcript?: string
  existing?: readonly string[]
} = {}): World {
  const calls: World['calls'] = { prompts: [], stored: [], transcripts: [] }
  const pending: Array<(answer: string) => void> = []
  const extractor: MemoryExtractorPort = {
    summarize(prompt) {
      calls.prompts.push(prompt)
      return new Promise<string>((resolve) => {
        pending.push(resolve)
      })
    },
  }
  let scope: 'project' | 'global' = options.autoExtractScope ?? 'project'
  const scheduler = new MemoryExtractionScheduler({
    extractor,
    settings: async () => ({
      autoExtract: options.autoExtract ?? true,
      autoExtractScope: scope,
    }),
    transcript: (sessionId, turnId) => {
      calls.transcripts.push({ sessionId, turnId })
      return Promise.resolve(options.transcript ?? 'User: I prefer vitest.\nAssistant: Noted.')
    },
    existing: () => Promise.resolve(options.existing ?? []),
    store: (facts, storedScope, sessionId) => {
      calls.stored.push({ facts, scope: storedScope, sessionId })
      return Promise.resolve()
    },
  })
  return {
    calls,
    settleNext(answer: string): void {
      const resolve = pending.shift()
      if (resolve === undefined) throw new Error('no pending summarize call')
      resolve(answer)
    },
    scheduler,
  }
}

const FACTS = '[{"type":"user","name":"prefers-vitest","text":"The user prefers vitest."}]'
const FACT = [{ type: 'user' as const, name: 'prefers-vitest', text: 'The user prefers vitest.' }]

/** Waits until `summarize` has started `count` runs (the run begins after the settings read). */
async function untilCalls(world_: World, count: number): Promise<void> {
  await vi.waitFor(() => expect(world_.calls.prompts).toHaveLength(count))
}

async function settle(world_: World): Promise<void> {
  await untilCalls(world_, 1)
  world_.settleNext(FACTS)
  await world_.scheduler.whenIdle()
}

describe('MemoryExtractionScheduler.onTurnTerminal', () => {
  it('E21: failed and cancelled turns never trigger', async () => {
    const w = world()
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'failed' })
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_2', status: 'cancelled' })
    await w.scheduler.whenIdle()
    expect(w.calls.prompts).toHaveLength(0)
    expect(w.calls.stored).toHaveLength(0)
  })

  it('E22: the setting being off disables extraction', async () => {
    const w = world({ autoExtract: false })
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    await w.scheduler.whenIdle()
    expect(w.calls.prompts).toHaveLength(0)
    expect(w.calls.stored).toHaveLength(0)
  })

  it('a completed turn extracts in the background and stores through the callback', async () => {
    const w = world()
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    // Background: the extraction is running before the caller awaits anything.
    await settle(w)
    expect(w.calls.transcripts).toEqual([{ sessionId: 's_1', turnId: 't_1' }])
    expect(w.calls.stored).toEqual([{ facts: FACT, scope: 'project', sessionId: 's_1' }])
  })

  it('E11: the same turnId triggers at most once', async () => {
    const w = world()
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    await settle(w)
    await w.scheduler.whenIdle()
    expect(w.calls.prompts).toHaveLength(1)
  })

  it('E11: the scope setting selects the storage scope', async () => {
    const w = world({ autoExtractScope: 'global' })
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    await settle(w)
    expect(w.calls.stored[0]?.scope).toBe('global')
  })

  it('E23: one extraction at a time; more than three pending are dropped', async () => {
    const w = world()
    for (let turn = 1; turn <= 5; turn += 1) {
      w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: `t_${turn}`, status: 'completed' })
    }
    // t_1 runs, t_2–t_4 queue, t_5 is dropped: exactly four model calls total.
    expect(w.scheduler.pendingCount()).toBe(3)
    await untilCalls(w, 1)
    for (let turn = 2; turn <= 4; turn += 1) {
      w.settleNext(FACTS)
      await untilCalls(w, turn)
    }
    w.settleNext(FACTS)
    await w.scheduler.whenIdle()
    expect(w.calls.prompts).toHaveLength(4)
    expect(w.calls.stored).toHaveLength(4)
  })

  it('an empty extraction stores nothing', async () => {
    const w = world()
    w.scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    await untilCalls(w, 1)
    w.settleNext('[]')
    await w.scheduler.whenIdle()
    expect(w.calls.stored).toHaveLength(0)
  })

  it('a transcript failure skips the turn without throwing', async () => {
    const calls: { prompts: string[] } = { prompts: [] }
    const scheduler = new MemoryExtractionScheduler({
      extractor: { summarize: (prompt) => { calls.prompts.push(prompt); return Promise.resolve(FACTS) } },
      settings: async () => ({ autoExtract: true, autoExtractScope: 'project' }),
      transcript: () => Promise.reject(new Error('log unavailable')),
      existing: () => Promise.resolve([]),
      store: () => Promise.resolve(),
    })
    scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    await scheduler.whenIdle()
    expect(calls.prompts).toHaveLength(0)
  })

  it('a store failure is swallowed (never surfaces to the turn path)', async () => {
    const scheduler = new MemoryExtractionScheduler({
      extractor: { summarize: () => Promise.resolve(FACTS) },
      settings: async () => ({ autoExtract: true, autoExtractScope: 'project' }),
      transcript: () => Promise.resolve('User: hi.'),
      existing: () => Promise.resolve([]),
      store: () => Promise.reject(new Error('disk full')),
    })
    scheduler.onTurnTerminal({ sessionId: 's_1', turnId: 't_1', status: 'completed' })
    await expect(scheduler.whenIdle()).resolves.toBeUndefined()
  })
})
