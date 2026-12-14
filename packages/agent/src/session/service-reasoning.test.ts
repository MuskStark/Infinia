import { describe, expect, it } from 'vitest'

import { createRig, modelSession, plainScript, T0_MS } from './orchestrator-rig.js'

/**
 * R36 request wiring (S-06 R20 / S-04 R23, 推理力度接线): the session's folded
 * `reasoningEffort` reaches every model request of a turn — `high` →
 * `reasoning:{effort:"high"}`, `null`/absent → no `reasoning` field (provider
 * default), and a PATCH between turns applies from the next turn on.
 */

describe('session reasoningEffort → model request (S-01 R36 / S-04 R23, E43–E45)', () => {
  it('E43: session effort high → the request carries reasoning {effort:"high"}', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { reasoningEffort: 'high' })
    expect(rig.service.get(sessionId).reasoningEffort).toBe('high')

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    expect(rig.chat.requests).toHaveLength(1)
    expect(rig.chat.requests[0]).toMatchObject({ reasoning: { effort: 'high' } })
  })

  it('E44: null/absent effort → no reasoning field on the request', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200)],
    })
    const sessionId = await modelSession(rig)
    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    expect('reasoning' in (rig.chat.requests[0] as object)).toBe(false)

    // An explicit null reset keeps the request free of `reasoning` (R36) and
    // the fold stores the provider default (R23, not `undefined`).
    await rig.service.update(sessionId, { reasoningEffort: null })
    expect(rig.service.get(sessionId).reasoningEffort).toBeNull()
    await rig.service.startTurn(sessionId, { text: '第二问' }).then((started) => started.done)
    expect('reasoning' in (rig.chat.requests[1] as object)).toBe(false)
  })

  it('E45: a PATCH between two turns changes the second request only', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200)],
    })
    const sessionId = await modelSession(rig)
    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    await rig.service.update(sessionId, { reasoningEffort: 'low' })
    await rig.service.startTurn(sessionId, { text: '第二问' }).then((started) => started.done)

    expect('reasoning' in (rig.chat.requests[0] as object)).toBe(false)
    expect(rig.chat.requests[1]).toMatchObject({ reasoning: { effort: 'low' } })
  })
})
