import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { foldEvent, initialState } from './fold.js'
import { createRig, modelSession, ofType, T0_MS } from './orchestrator-rig.js'

/**
 * specs/session R27/E27 〔2026-12-26 补〕: the session's `subagentModel` — a
 * non-empty string pins the model the session's `task` child sessions use,
 * explicit `null` returns to following the global role, and the fold ignores
 * anything else (the `sandbox` discipline). The service writes the value
 * verbatim into exactly one `session.updated` patch, and the state always
 * carries the key (`null` = following), the way it always carries `model`.
 */

const iso = (ms: number): string => new Date(ms).toISOString()

function patchFrame(seq: number, patch: Record<string, unknown>): Event {
  return {
    seq,
    ts: iso(T0_MS),
    sessionId: 's_1',
    turnId: null,
    type: 'session.updated',
    payload: { sessionId: 's_1', patch },
  }
}

describe('subagentModel fold (specs/session R27/E27)', () => {
  it('starts null and carries the key from the initial state on', () => {
    const state = initialState()
    expect('subagentModel' in state).toBe(true)
    expect(state.subagentModel).toBeNull()
  })

  it('a non-empty string pins, explicit null returns to following, junk is ignored', () => {
    const state = initialState()
    foldEvent(state, patchFrame(2, { subagentModel: 'm-b' }))
    expect(state.subagentModel).toBe('m-b')
    // E27: the explicit null writes the follow value back.
    foldEvent(state, patchFrame(3, { subagentModel: null }))
    expect(state.subagentModel).toBeNull()
    // Junk (42, empty string, other types) is ignored like a bad `sandbox` —
    // the previous value survives (E27 hand-written frames).
    foldEvent(state, patchFrame(4, { subagentModel: 42 }))
    expect(state.subagentModel).toBeNull()
    foldEvent(state, patchFrame(5, { subagentModel: '' }))
    expect(state.subagentModel).toBeNull()
    foldEvent(state, patchFrame(6, { subagentModel: {} }))
    expect(state.subagentModel).toBeNull()
    // A later pin still lands after the ignored frames.
    foldEvent(state, patchFrame(7, { subagentModel: 'm-c' }))
    expect(state.subagentModel).toBe('m-c')
  })
})

describe('subagentModel PATCH passthrough (specs/session R27/E27)', () => {
  it('update appends exactly one session.updated with the verbatim patch; the model leg is untouched', async () => {
    const rig = await createRig()
    const sessionId = await modelSession(rig)
    expect(rig.service.get(sessionId).subagentModel).toBeNull()

    await rig.service.update(sessionId, { subagentModel: 'm-b' })
    const patches = ofType(rig.published, 'session.updated')
      .map((event) => event.payload.patch)
      .filter((patch) => 'subagentModel' in patch)
    expect(patches).toHaveLength(1)
    expect(patches[0]).toEqual({ subagentModel: 'm-b' })
    const state = rig.service.get(sessionId)
    expect(state.subagentModel).toBe('m-b')
    expect(state.model).toBe('test-model') // E27: the session's own model is untouched
    // No turn.* frame rides a field patch (E27).
    expect(ofType(rig.published, 'turn.started')).toHaveLength(0)
  })

  it('an explicit null patch folds back to following', async () => {
    const rig = await createRig()
    const sessionId = await modelSession(rig)
    await rig.service.update(sessionId, { subagentModel: 'm-b' })
    await rig.service.update(sessionId, { subagentModel: null })
    expect(rig.service.get(sessionId).subagentModel).toBeNull()
    const patches = ofType(rig.published, 'session.updated')
      .map((event) => event.payload.patch)
      .filter((patch) => 'subagentModel' in patch)
    expect(patches.at(-1)).toEqual({ subagentModel: null })
  })

  it('createSession with the field rides the creation session.updated frame in seq order', async () => {
    const rig = await createRig()
    const state = await rig.service.createSession(undefined, { subagentModel: 'm-b' })
    expect(state.subagentModel).toBe('m-b')
    // S-04 R2: the publish order is the seq order across the creation frames.
    const seqs = rig.published.map((event) => event.seq)
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs)
    expect(ofType(rig.published, 'session.updated').at(-1)?.payload.patch).toEqual({ subagentModel: 'm-b' })
  })

  it('createSession with a project keeps the created → project.set → updated order', async () => {
    const rig = await createRig()
    const state = await rig.service.createSession('proj_1', { subagentModel: 'm-b' })
    expect(state.subagentModel).toBe('m-b')
    expect(state.projectId).toBe('proj_1')
    expect(rig.published.map((event) => event.type)).toEqual(['session.created', 'session.project.set', 'session.updated'])
  })

  it('createSession without the field appends no patch — the key still renders null', async () => {
    const rig = await createRig()
    const state = await rig.service.createSession()
    expect(rig.published.every((event) => event.type !== 'session.updated')).toBe(true)
    expect(state.subagentModel).toBeNull()
  })
})
