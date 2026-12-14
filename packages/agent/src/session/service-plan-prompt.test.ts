import { describe, expect, it } from 'vitest'

import { PLAN_MODE_PROMPT_LINE } from '../tools/plan-mode/index.js'
import { createRig, modelSession, plainScript, toolScript, T0_MS } from './orchestrator-rig.js'

/**
 * R41 plan-mode system prompt line (turn/SPEC.md E57): the plan line rides
 * the per-session prompt provider, appears only while the folded mode is
 * `plan`, and the R33 snapshot re-renders exactly once when the mode flips
 * (cache key = model id + session mode) then freezes again.
 */

const BASE = 'base prompt'

describe('plan-mode system prompt line (R41 / R33, E57)', () => {
  it('the line appears in plan, disappears in default, re-rendering once per flip', async () => {
    let renders = 0
    const rig = await createRig({
      systemPrompt: () => {
        renders += 1
        return BASE
      },
      scripts: [
        plainScript(T0_MS + 100), // turn 1: single plain round (default)
        toolScript(T0_MS + 200, 'c_1', 'read'), // turn 2 round 1 (plan)
        plainScript(T0_MS + 300), // turn 2 round 2 (plan)
        plainScript(T0_MS + 400), // turn 3: single plain round (default)
      ],
    })
    const sessionId = await modelSession(rig)

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    const requestOf = (index: number): string | undefined => {
      const first = rig.chat.requests[index]?.messages[0]
      return first?.role === 'system' ? first.content[0]?.type === 'text' ? first.content[0].text : undefined : undefined
    }
    expect(requestOf(0)).toBe(BASE)
    expect(renders).toBe(1)

    await rig.service.update(sessionId, { mode: 'plan' })
    await rig.service.startTurn(sessionId, { text: '第二问' }).then((started) => started.done)
    const planned = `${BASE}\n${PLAN_MODE_PROMPT_LINE}`
    expect(requestOf(1)).toBe(planned)
    expect(requestOf(2)).toBe(planned)
    expect(renders).toBe(2)

    await rig.service.update(sessionId, { mode: 'default' })
    await rig.service.startTurn(sessionId, { text: '第三问' }).then((started) => started.done)
    expect(requestOf(3)).toBe(BASE)
    expect(renders).toBe(3)
  })

  it('a null provider render becomes the bare plan line while in plan', async () => {
    const rig = await createRig({
      systemPrompt: () => null,
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200)],
    })
    const sessionId = await modelSession(rig)

    await rig.service.startTurn(sessionId, { text: '第一问' }).then((started) => started.done)
    expect(rig.chat.requests[0]?.messages.some((message) => message.role === 'system')).toBe(false)

    await rig.service.update(sessionId, { mode: 'plan' })
    await rig.service.startTurn(sessionId, { text: '第二问' }).then((started) => started.done)
    const first = rig.chat.requests[1]?.messages[0]
    expect(first?.role).toBe('system')
    expect(first?.role === 'system' && first.content[0]?.type === 'text' && first.content[0].text).toBe(PLAN_MODE_PROMPT_LINE)
  })
})
