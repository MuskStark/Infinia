import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { ECONOMY_PROMPT_LINE } from './economy-prompt.js'
import { foldEvent, initialState } from './fold.js'
import { createRig, modelSession, ofType, plainScript, T0_MS } from './orchestrator-rig.js'
import { PLAN_MODE_PROMPT_LINE } from '../tools/plan-mode/index.js'

/**
 * specs/economy R1/R3 (E1–E3, E9): the session's `economy` switch folds from
 * booleans only, rides one `session.updated` patch, and adds one system
 * prompt line from the next turn on — re-rendering the frozen prompt exactly
 * once per flip, the way a plan-mode flip does (S-01 R33/R41).
 */

const BASE = 'base prompt'
const iso = (ms: number): string => new Date(ms).toISOString()

function patchFrame(seq: number, patch: Record<string, unknown>): Event {
  return { seq, ts: iso(T0_MS), sessionId: 's_1', turnId: null, type: 'session.updated', payload: { sessionId: 's_1', patch } }
}

describe('economy fold (specs/economy R1)', () => {
  it('starts false and folds booleans only', () => {
    const state = initialState()
    expect('economy' in state).toBe(true)
    expect(state.economy).toBe(false)
    foldEvent(state, patchFrame(2, { economy: true }))
    expect(state.economy).toBe(true)
    // E2: a hand-written non-boolean is ignored — the value survives.
    foldEvent(state, patchFrame(3, { economy: 'yes' }))
    expect(state.economy).toBe(true)
    foldEvent(state, patchFrame(4, { economy: null }))
    expect(state.economy).toBe(true)
    foldEvent(state, patchFrame(5, { economy: false }))
    expect(state.economy).toBe(false)
  })

  it('update appends exactly one session.updated with the verbatim boolean and no turn frame', async () => {
    const rig = await createRig()
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { economy: true })
    const patches = ofType(rig.published, 'session.updated')
      .map((event) => event.payload.patch)
      .filter((patch) => 'economy' in patch)
    expect(patches).toEqual([{ economy: true }])
    expect(rig.service.get(sessionId).economy).toBe(true)
    expect(ofType(rig.published, 'turn.started')).toHaveLength(0)
  })

  it('createSession with the field rides the creation frame; without it the key renders false', async () => {
    const rig = await createRig()
    expect((await rig.service.createSession(undefined, { economy: true })).economy).toBe(true)
    expect(ofType(rig.published, 'session.updated').at(-1)?.payload.patch).toEqual({ economy: true })
    const bare = await createRig()
    expect((await bare.service.createSession()).economy).toBe(false)
    expect(bare.published.every((event) => event.type !== 'session.updated')).toBe(true)
  })
})

describe('economy system prompt line (specs/economy R3, E3)', () => {
  it('appears from the next turn on, goes away again, and re-renders once per flip', async () => {
    let renders = 0
    const rig = await createRig({
      systemPrompt: () => {
        renders += 1
        return BASE
      },
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200), plainScript(T0_MS + 300)],
    })
    const sessionId = await modelSession(rig)
    const requestOf = (index: number): string | undefined => {
      const first = rig.chat.requests[index]?.messages[0]
      return first?.role === 'system' ? first.content[0]?.type === 'text' ? first.content[0].text : undefined : undefined
    }

    await rig.service.startTurn(sessionId, { text: '一' }).then((started) => started.done)
    expect(requestOf(0)).toBe(BASE)

    await rig.service.update(sessionId, { economy: true })
    await rig.service.startTurn(sessionId, { text: '二' }).then((started) => started.done)
    expect(requestOf(1)).toBe(`${BASE}\n${ECONOMY_PROMPT_LINE}`)

    await rig.service.update(sessionId, { economy: false })
    await rig.service.startTurn(sessionId, { text: '三' }).then((started) => started.done)
    expect(requestOf(2)).toBe(BASE)
    expect(renders).toBe(3)
  })

  it('sits after the plan line when both apply', async () => {
    const rig = await createRig({ systemPrompt: () => BASE, scripts: [plainScript(T0_MS + 100)] })
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { mode: 'plan', economy: true })
    await rig.service.startTurn(sessionId, { text: '一' }).then((started) => started.done)
    const first = rig.chat.requests[0]?.messages[0]
    expect(first?.role === 'system' && first.content[0]?.type === 'text' && first.content[0].text).toBe(
      `${BASE}\n${PLAN_MODE_PROMPT_LINE}\n${ECONOMY_PROMPT_LINE}`,
    )
  })
})
