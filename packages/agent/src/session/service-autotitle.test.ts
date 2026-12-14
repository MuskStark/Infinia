import { describe, expect, it } from 'vitest'

import { createRig, modelSession, plainScript, T0_MS } from './orchestrator-rig.js'

/**
 * Session auto-title (specs/turn/SPEC.md R27〔2026-12-03 补〕): the first
 * `startTurn` of an untitled session appends a `session.updated` title patch —
 * the input's first line with `@`/`/` reference tokens stripped, truncated to
 * 40 code points — before `turn.started`. Titled sessions are never
 * overwritten; an input with nothing left after stripping stays untitled.
 */

describe('session auto-title (R27〔2026-12-03 补〕)', () => {
  it('E21: the first start appends the title patch before turn.started', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    const sessionId = await modelSession(rig)

    const started = await rig.service.startTurn(sessionId, { text: '@README.md @/deploy 帮我看看这个仓库的结构' })
    await started.done

    expect(rig.published[2]).toMatchObject({
      seq: 3,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch: { title: '帮我看看这个仓库的结构' } },
    })
    expect(rig.published[3]).toMatchObject({ type: 'turn.started' })
    expect(rig.service.get(sessionId).title).toBe('帮我看看这个仓库的结构')
  })

  it('the title is never overwritten by later starts', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200)] })
    const sessionId = await modelSession(rig)

    const first = await rig.service.startTurn(sessionId, { text: '第一回合' })
    await first.done
    const updatesAfterFirst = rig.published.filter((event) => event.type === 'session.updated')
    // The model patch of `modelSession` plus exactly one auto-title patch.
    expect(updatesAfterFirst).toHaveLength(2)

    const second = await rig.service.startTurn(sessionId, { text: '第二回合不起标题' })
    await second.done

    expect(rig.published.filter((event) => event.type === 'session.updated')).toHaveLength(2)
    expect(rig.service.get(sessionId).title).toBe('第一回合')
  })

  it('a first line of nothing but reference tokens stays untitled', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    const sessionId = await modelSession(rig)

    const started = await rig.service.startTurn(sessionId, { text: '@a @b /c\n第二行不是首行' })
    await started.done

    const titlePatches = rig.published.filter(
      (event) => event.type === 'session.updated' && 'title' in event.payload.patch,
    )
    expect(titlePatches).toEqual([])
    expect(rig.service.get(sessionId).title).toBe('')
  })

  it('long first lines truncate to 40 code points', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    const sessionId = await modelSession(rig)

    const started = await rig.service.startTurn(sessionId, { text: `${'x'.repeat(60)} tail` })
    await started.done

    expect(rig.service.get(sessionId).title).toBe('x'.repeat(40))
  })
})
