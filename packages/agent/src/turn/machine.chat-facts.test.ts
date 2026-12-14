import { describe, expect, it } from 'vitest'

import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'
import type { ScriptedStream } from './testing.js'

/**
 * R40 machine-level wiring (turn/SPEC.md R40, E54–E56; canonical core path of
 * the model-overrides compat card): the `chatFacts` resolver reaches
 * `assembleRequest` through `RoundDeps` — the request carries the model's
 * compat rules, the session effort wins over the model default effort, and
 * neither present → the request stays without `compat`/`reasoning`.
 */

const T0 = TURN_TEST_EPOCH

/** One plain-text round that ends the turn. */
const plain = (startAt: number): ScriptedStream => ({
  startAt,
  steps: [
    { at: startAt, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
    { at: startAt, event: { type: 'finish', reason: 'stop' } },
  ],
})

describe('TurnMachine chat facts → request (R40, E54–E56)', () => {
  it('E54: the request carries the model compat rules and its default effort', async () => {
    const rig = createTestMachine({
      scripts: [plain(T0 + 100)],
      chatFacts: () => ({ compat: ['temperature_one'], reasoningEffort: 'high' }),
    })
    await rig.machine.start({ text: '第一问' })
    expect(rig.chat.requests).toHaveLength(1)
    expect(rig.chat.requests[0]).toMatchObject({
      compat: ['temperature_one'],
      reasoning: { effort: 'high' },
    })
  })

  it('E55: the session effort wins over the model default effort', async () => {
    const rig = createTestMachine({
      scripts: [plain(T0 + 100)],
      reasoningEffort: () => 'low',
      chatFacts: () => ({ compat: ['temperature_one'], reasoningEffort: 'high' }),
    })
    await rig.machine.start({ text: '第一问' })
    expect(rig.chat.requests[0]).toMatchObject({
      compat: ['temperature_one'],
      reasoning: { effort: 'low' },
    })
  })

  it('E56: empty compat and no effort on either side → no fields at all', async () => {
    const rig = createTestMachine({
      scripts: [plain(T0 + 100)],
      chatFacts: () => ({ compat: [] }),
    })
    await rig.machine.start({ text: '第一问' })
    const request = rig.chat.requests[0] as object
    expect('compat' in request).toBe(false)
    expect('reasoning' in request).toBe(false)
  })

  it('R40: a null resolution leaves the request bare like an absent resolver', async () => {
    const rig = createTestMachine({
      scripts: [plain(T0 + 100)],
      chatFacts: () => null,
    })
    await rig.machine.start({ text: '第一问' })
    const request = rig.chat.requests[0] as object
    expect('compat' in request).toBe(false)
    expect('reasoning' in request).toBe(false)
  })
})
