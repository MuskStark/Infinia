import { describe, expect, it } from 'vitest'
import { EventSchemas } from '@infinia/v2-protocol'

import { sumUsage, usageUpdated } from './usage.js'

describe('usageUpdated', () => {
  it('E13: upstream values win verbatim', () => {
    expect(
      usageUpdated({
        upstream: { inputTokens: 1200, outputTokens: 300 },
        requestText: 'ignored',
        responseText: 'ignored',
        contextWindow: 131_072,
      }),
    ).toEqual({ inputTokens: 1200, outputTokens: 300, contextWindow: 131_072 })
  })

  it('E13: without upstream values both counts fall back to estimation', () => {
    // outputTokens is 10 for `你好，世界` — see the E2 erratum note in
    // estimate.test.ts (the spec's 12 counts 6 code points; the literal has 5).
    expect(
      usageUpdated({
        upstream: undefined,
        requestText: 'Hello, world!',
        responseText: '你好，世界',
        contextWindow: 131_072,
      }),
    ).toEqual({ inputTokens: 4, outputTokens: 10, contextWindow: 131_072 })
  })

  it('falls back per field when the upstream reports only one count', () => {
    expect(
      usageUpdated({
        upstream: { inputTokens: 1200 },
        requestText: 'ignored',
        responseText: '你好，世界',
        contextWindow: 32_768,
      }),
    ).toEqual({ inputTokens: 1200, outputTokens: 10, contextWindow: 32_768 })
  })

  it('produces a frame valid for the protocol `usage.updated` schema', () => {
    const update = usageUpdated({
      upstream: { inputTokens: 1200, outputTokens: 300 },
      requestText: '',
      responseText: '',
      contextWindow: 131_072,
    })
    const schema = EventSchemas.find((member) => member.shape.type.value === 'usage.updated')
    const frame = schema?.parse({
      seq: 1,
      ts: '2026-12-02T00:00:00.000Z',
      sessionId: 's_1',
      turnId: 't_1',
      type: 'usage.updated',
      payload: update,
    })
    expect(frame?.type).toBe('usage.updated')
  })

  it('R19: passes through the upstream cache/reasoning breakdowns when reported', () => {
    expect(
      usageUpdated({
        upstream: { inputTokens: 1200, outputTokens: 300, cachedInputTokens: 900, reasoningTokens: 120 },
        requestText: 'ignored',
        responseText: 'ignored',
        contextWindow: 131_072,
      }),
    ).toEqual({
      inputTokens: 1200,
      outputTokens: 300,
      contextWindow: 131_072,
      cachedInputTokens: 900,
      reasoningTokens: 120,
    })
  })

  it('R19: omits the breakdowns when the upstream does not report them', () => {
    expect(
      usageUpdated({
        upstream: { inputTokens: 1200, outputTokens: 300 },
        requestText: 'ignored',
        responseText: 'ignored',
        contextWindow: 131_072,
      }),
    ).toEqual({ inputTokens: 1200, outputTokens: 300, contextWindow: 131_072 })
  })
})

describe('sumUsage', () => {
  it('E14: accumulates the turn totals', () => {
    expect(
      sumUsage([
        { inputTokens: 1200, outputTokens: 100 },
        { inputTokens: 800, outputTokens: 50 },
      ]),
    ).toEqual({ inputTokens: 2000, outputTokens: 150 })
  })

  it('sums to zero for an empty turn', () => {
    expect(sumUsage([])).toEqual({ inputTokens: 0, outputTokens: 0 })
  })

  it('R19: sums the breakdowns of the rounds that report them', () => {
    expect(
      sumUsage([
        { inputTokens: 100, outputTokens: 20, cachedInputTokens: 60, reasoningTokens: 8 },
        { inputTokens: 50, outputTokens: 10, cachedInputTokens: 30, reasoningTokens: 4 },
      ]),
    ).toEqual({ inputTokens: 150, outputTokens: 30, cachedInputTokens: 90, reasoningTokens: 12 })
  })

  it('R19: keeps the breakdowns absent when no round reports them', () => {
    expect(
      sumUsage([
        { inputTokens: 100, outputTokens: 20 },
        { inputTokens: 50, outputTokens: 10 },
      ]),
    ).toEqual({ inputTokens: 150, outputTokens: 30 })
  })

  it('R19: sums only the defined values across mixed rounds', () => {
    expect(
      sumUsage([
        { inputTokens: 100, outputTokens: 20, cachedInputTokens: 60 },
        { inputTokens: 50, outputTokens: 10 },
        { inputTokens: 30, outputTokens: 5, reasoningTokens: 6 },
      ]),
    ).toEqual({ inputTokens: 180, outputTokens: 35, cachedInputTokens: 60, reasoningTokens: 6 })
  })
})
