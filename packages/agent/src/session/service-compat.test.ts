import { describe, expect, it } from 'vitest'

import { createRig, modelSession, plainScript, T0_MS } from './orchestrator-rig.js'

/**
 * R40 session-side wiring (turn/SPEC.md R40, E54–E56): the session resolves
 * the chat (`resolveChatFacts` — the composition root binds
 * `ProviderService.resolveChat`) and the machine threads the facts through
 * `RoundDeps` into every request of the turn.
 */

describe('session resolveChatFacts → model request (R40, E54–E56)', () => {
  it('E54: the request carries the model compat rules and its default effort', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100)],
      resolveChatFacts: () => ({ compat: ['temperature_one'], reasoningEffort: 'high' }),
    })
    const sessionId = await modelSession(rig)

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    expect(rig.chat.requests).toHaveLength(1)
    expect(rig.chat.requests[0]).toMatchObject({
      compat: ['temperature_one'],
      reasoning: { effort: 'high' },
    })
  })

  it('E55: the session effort wins over the model default effort', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100)],
      resolveChatFacts: () => ({ compat: ['temperature_one'], reasoningEffort: 'high' }),
    })
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { reasoningEffort: 'low' })

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    expect(rig.chat.requests[0]).toMatchObject({
      compat: ['temperature_one'],
      reasoning: { effort: 'low' },
    })
  })

  it('E56: empty compat and no effort on either side → no fields at all', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100)],
      resolveChatFacts: () => ({ compat: [] }),
    })
    const sessionId = await modelSession(rig)

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    const request = rig.chat.requests[0] as object
    expect('compat' in request).toBe(false)
    expect('reasoning' in request).toBe(false)
  })

  it('R40: an unresolvable chat leaves the request bare (session effort still applies)', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100)],
      resolveChatFacts: () => null,
    })
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { reasoningEffort: 'medium' })

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    expect(rig.chat.requests[0]).toMatchObject({ reasoning: { effort: 'medium' } })
    expect('compat' in (rig.chat.requests[0] as object)).toBe(false)
  })
})
