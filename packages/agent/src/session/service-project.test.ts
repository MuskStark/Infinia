import { describe, expect, it } from 'vitest'

import { createRig } from './orchestrator-rig.js'

/**
 * specs/projects (card P1) session-side tests: `createSession(projectId)`
 * appends the additive `session.project.set` frame right after
 * `session.created` (R3), the fold exposes `projectId` on the state, and
 * legacy logs without the frame fold as `projectId: null` (R8/E10).
 */

describe('SessionService.createSession with a project (specs/projects R3, card P1)', () => {
  it('E4: creating with a projectId folds and publishes session.project.set', async () => {
    const rig = await createRig({ generateId: () => 's_1' })
    const state = await rig.service.createSession('p_a')
    expect(state.projectId).toBe('p_a')
    // Publication order follows seq order: created first, then project.set.
    expect(rig.published.map((event) => event.type)).toEqual([
      'session.created',
      'session.project.set',
    ])
    expect(rig.published[1]).toMatchObject({ sessionId: 's_1', payload: { projectId: 'p_a' } })
    // The frame is in the log, so a reload folds the same membership.
    const reloaded = await rig.logs.load('s_1')
    expect(reloaded.projectId).toBe('p_a')
  })

  it('creates without a project when no projectId is given (legacy shape)', async () => {
    const rig = await createRig({ generateId: () => 's_1' })
    const state = await rig.service.createSession()
    expect(state.projectId).toBeNull()
    expect(rig.published.map((event) => event.type)).toEqual(['session.created'])
  })

  it('E10: a log lacking the frame folds as projectId null (legacy session)', async () => {
    const rig = await createRig({ generateId: () => 's_1' })
    await rig.service.createSession()
    await rig.service.update('s_1', { title: '旧对话' })
    const state = rig.service.get('s_1')
    expect(state.title).toBe('旧对话')
    expect(state.projectId).toBeNull()
  })
})
