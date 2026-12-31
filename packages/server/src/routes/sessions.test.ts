import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { addBearerAuth } from '../auth.js'
import { installErrorHandler } from '../errors.js'
import { registerRoutes } from '../routes.js'
import { registerSessionRoutes } from './sessions.js'
import { T0, buildTestApp, call, makeDeps, sessionState } from './session-test-support.js'

/** S-15 examples for the session resource routes: E2–E6, E17, R29 list, R5/R6/R7. */
function appWithDeps(): ReturnType<typeof makeDeps> & { app: FastifyInstance } {
  const test = makeDeps()
  const app = buildTestApp((instance) => {
    registerSessionRoutes(instance, test.deps)
  })
  return { ...test, app }
}

describe('POST /api/v1/sessions (S-15 E2)', () => {
  it('creates a session and returns every Session field (E2)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions', { title: '周报' })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({
      id: 's_1',
      subagentModel: null,
      // specs/economy R1: the fold default; the key renders like `pinned`.
      economy: false,
      title: '周报',
      model: null,
      sandbox: 'workspace-write',
      reasoningEffort: null,
      approvalPolicy: 'on-request',
      mode: 'default',
      pinned: false,
      archived: false,
      status: 'idle',
      createdAt: T0,
      updatedAt: T0,
      // specs/projects R8 (card P1): the fake facet is unwired here, so the
      // created session carries the legacy `null` project.
      projectId: null,
    })
  })

  it('rejects unknown body fields with 400 INVALID_BODY pointing at the field (R6)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions', { title: 'x', extra: 1 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'extra' })
  })

  it('rejects a reference to an unknown model with 400 INVALID_MODEL (R7)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions', { model: 'm_missing' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_MODEL')
    expect(res.json().error.details).toEqual({ path: 'model' })
  })

  it('accepts a known model id', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions', { model: 'm_1' })
    expect(res.statusCode).toBe(201)
    expect(res.json().model).toBe('m_1')
  })

  it('stores the economy switch on create; absent reads false (specs/economy R1, E1)', async () => {
    const test = appWithDeps()
    const on = await call(test.app, 'POST', '/api/v1/sessions', { economy: true })
    expect(on.statusCode).toBe(201)
    expect((on.json() as { economy: boolean }).economy).toBe(true)
    expect(test.sessions.get('s_1').economy).toBe(true)
    // The E2 exact-resource assert above already covers the absent-key case.
  })
})

describe('GET /api/v1/sessions (S-15 E3, R29 ordering and filters)', () => {
  function seededApp(): ReturnType<typeof appWithDeps> {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ id: 's_p', title: 'Pinned plan', pinned: true, updatedAt: T0 }))
    test.sessions.seed(sessionState({ id: 's_1', title: 'Weekly Report', updatedAt: '2026-12-03T10:00:00.000Z' }))
    test.sessions.seed(sessionState({ id: 's_2', title: 'Random notes', updatedAt: '2026-12-03T09:00:00.000Z' }))
    test.sessions.seed(sessionState({ id: 's_3', title: 'Old stuff', archived: true, updatedAt: '2026-12-03T11:00:00.000Z' }))
    return test
  }

  it('pages pinned-first with nextCursor, and exhausts the list (E3, R29)', async () => {
    const test = seededApp()
    const first = await call(test.app, 'GET', '/api/v1/sessions?limit=2')
    expect(first.statusCode).toBe(200)
    const firstBody = first.json() as { items: { id: string }[]; nextCursor: string | null }
    expect(firstBody.items.map((session) => session.id)).toEqual(['s_p', 's_1'])
    expect(typeof firstBody.nextCursor).toBe('string')
    const second = await call(test.app, 'GET', `/api/v1/sessions?limit=2&cursor=${String(firstBody.nextCursor)}`)
    expect(second.statusCode).toBe(200)
    const secondBody = second.json() as { items: { id: string }[]; nextCursor: string | null }
    expect(secondBody.items.map((session) => session.id)).toEqual(['s_2'])
    expect(secondBody.nextCursor).toBeNull()
  })

  it('filters by case-insensitive title substring (R29)', async () => {
    const test = seededApp()
    const res = await call(test.app, 'GET', '/api/v1/sessions?query=report')
    expect(res.statusCode).toBe(200)
    expect((res.json() as { items: { id: string }[] }).items.map((session) => session.id)).toEqual(['s_1'])
  })

  it('archived=true includes archived sessions; absent/false return the unarchived only (R29〔2026-12-03 补〕)', async () => {
    const test = seededApp()
    const all = await call(test.app, 'GET', '/api/v1/sessions?archived=true')
    expect((all.json() as { items: { id: string }[] }).items.map((session) => session.id)).toEqual([
      's_p',
      's_3',
      's_1',
      's_2',
    ])
    const excluded = await call(test.app, 'GET', '/api/v1/sessions?archived=false')
    expect((excluded.json() as { items: { id: string }[] }).items.map((session) => session.id)).toEqual([
      's_p',
      's_1',
      's_2',
    ])
    const absent = await call(test.app, 'GET', '/api/v1/sessions')
    expect((absent.json() as { items: { id: string }[] }).items.map((session) => session.id)).toEqual([
      's_p',
      's_1',
      's_2',
    ])
  })

  it('renders the injected settings default sandbox for sessions without an explicit one', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ sandbox: null }))
    ;(
      test.deps.sessions as unknown as { defaultSandbox: () => 'read-only' | 'workspace-write' | 'full-access' }
    ).defaultSandbox = () => 'read-only'
    const res = await call(test.app, 'GET', '/api/v1/sessions/s_1')
    expect(res.statusCode).toBe(200)
    expect((res.json() as { sandbox: string }).sandbox).toBe('read-only')
    // Without the injected default the resource falls back to S-15 E2's value.
    const bare = appWithDeps()
    bare.sessions.seed(sessionState({ sandbox: null }))
    const bareRes = await call(bare.app, 'GET', '/api/v1/sessions/s_1')
    expect((bareRes.json() as { sandbox: string }).sandbox).toBe('workspace-write')
  })

  it('rejects a malformed limit with 400 INVALID_QUERY', async () => {
    const test = seededApp()
    const res = await call(test.app, 'GET', '/api/v1/sessions?limit=abc')
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_QUERY')
    expect(res.json().error.details).toEqual({ path: 'limit' })
  })

  it('clamps limit to the R5 boundaries', async () => {
    const test = seededApp()
    const zero = await call(test.app, 'GET', '/api/v1/sessions?limit=0')
    expect((zero.json() as { items: unknown[] }).items).toHaveLength(1)
    const huge = await call(test.app, 'GET', '/api/v1/sessions?limit=500')
    expect((huge.json() as { items: unknown[] }).items).toHaveLength(3)
    expect((huge.json() as { nextCursor: string | null }).nextCursor).toBeNull()
  })
})

describe('PATCH /api/v1/sessions/:id (S-15 E4–E6, R8)', () => {
  it('renames and pins (E4)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { title: '新标题', pinned: true })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { title: string; pinned: boolean }
    expect(body.title).toBe('新标题')
    expect(body.pinned).toBe(true)
  })

  it('refuses full-access without confirm and changes nothing (E5/R8)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ sandbox: 'workspace-write' }))
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { sandbox: 'full-access' })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN_SANDBOX_ESCALATION')
    expect(res.json().error.details).toEqual({ path: 'confirm' })
    const after = await call(test.app, 'GET', '/api/v1/sessions/s_1')
    expect((after.json() as { sandbox: string }).sandbox).toBe('workspace-write')
  })

  it('allows full-access with confirm:true (E6/R8)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ sandbox: 'workspace-write' }))
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { sandbox: 'full-access', confirm: true })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { sandbox: string }).sandbox).toBe('full-access')
  })

  it('rejects unknown patch fields (R6)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { nope: true })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'nope' })
  })

  it('answers 404 SESSION_NOT_FOUND for a missing session (R7)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_missing', { title: 'x' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })

  it('stores reasoningEffort and echoes it on the resource (S-04 R23)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { reasoningEffort: 'high' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { reasoningEffort: string }).reasoningEffort).toBe('high')
    expect(test.sessions.get('s_1').reasoningEffort).toBe('high')
  })

  it('resets reasoningEffort to the provider default with null (S-04 R23)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ reasoningEffort: 'high' }))
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { reasoningEffort: null })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { reasoningEffort: string | null }).reasoningEffort).toBeNull()
    expect(test.sessions.get('s_1').reasoningEffort).toBeNull()
  })

  it('rejects an unknown reasoningEffort level with 400 INVALID_BODY (S-04 R23)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { reasoningEffort: 'extreme' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(test.sessions.get('s_1').reasoningEffort).toBeNull()
  })

  it('stores mode and renders default when the fold never carried it (S-04 R25/E22)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const initial = await call(test.app, 'GET', '/api/v1/sessions/s_1')
    expect((initial.json() as { mode: string }).mode).toBe('default')

    const plan = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { mode: 'plan' })
    expect(plan.statusCode).toBe(200)
    expect((plan.json() as { mode: string }).mode).toBe('plan')
    expect(test.sessions.get('s_1').mode).toBe('plan')

    const back = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { mode: 'default' })
    expect((back.json() as { mode: string }).mode).toBe('default')
    expect(test.sessions.get('s_1').mode).toBe('default')
  })

  it('rejects an unknown mode value with 400 INVALID_BODY (S-04 E22)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { mode: 'extreme' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'mode' })
    expect(test.sessions.get('s_1').mode).toBeNull()
  })

  it('passes order through: the resource echoes it and exactly one update carries the patch (specs/http R46, E26)', async () => {
    const test = appWithDeps()
    const without = await call(test.app, 'GET', '/api/v1/sessions/s_1')
    expect((without.json() as { order?: number }).order).toBeUndefined()

    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { order: 15 })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { order: number }).order).toBe(15)
    expect(test.sessions.get('s_1').order).toBe(15)
    // Exactly one `session.updated` (one update call) with `patch.order === 15`.
    expect(test.sessions.updated).toEqual([{ sessionId: 's_1', patch: { order: 15 } }])
  })

  it('rejects a non-number order with 400 INVALID_BODY and no frame (specs/http R46)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { order: 'x' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'order' })
    expect(test.sessions.updated).toEqual([])
  })

  // specs/economy R1 (E1): the switch rides one `session.updated` frame with
  // `patch.economy` verbatim and folds into the session field, like `order`.
  it('passes economy through: the resource echoes it and exactly one frame carries the patch (specs/economy R1, E1)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const on = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { economy: true })
    expect(on.statusCode).toBe(200)
    expect((on.json() as { economy: boolean }).economy).toBe(true)
    expect(test.sessions.get('s_1').economy).toBe(true)
    expect(test.sessions.updated).toEqual([{ sessionId: 's_1', patch: { economy: true } }])

    const off = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { economy: false })
    expect((off.json() as { economy: boolean }).economy).toBe(false)
    expect(test.sessions.get('s_1').economy).toBe(false)
  })

  it('rejects non-boolean economy values with 400 INVALID_BODY and no frame (specs/economy R1, E2)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    for (const economy of [null, 'true', 0]) {
      const res = await call(test.app, 'PATCH', '/api/v1/sessions/s_1', { economy })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_BODY')
      expect(res.json().error.details).toEqual({ path: 'economy' })
      expect(test.sessions.get('s_1').economy).toBe(false)
    }
    expect(test.sessions.updated).toEqual([])
  })
})

describe('GET/DELETE /api/v1/sessions/:id (S-15 E17, R7)', () => {
  it('returns the session resource', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'GET', '/api/v1/sessions/s_1')
    expect(res.statusCode).toBe(200)
    expect((res.json() as { id: string }).id).toBe('s_1')
  })

  it('answers 404 SESSION_NOT_FOUND for a missing session (E17)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/sessions/s_missing')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })

  it('deletes with 204 and makes the session disappear', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'DELETE', '/api/v1/sessions/s_1')
    expect(res.statusCode).toBe(204)
    const after = await call(test.app, 'GET', '/api/v1/sessions/s_1')
    expect(after.statusCode).toBe(404)
  })

  it('answers 404 when deleting a missing session', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'DELETE', '/api/v1/sessions/s_missing')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})

describe('routes.ts registration (card R2.1b)', () => {
  it('registers the session-domain routes when deps.sessions is provided', async () => {
    const test = makeDeps()
    test.sessions.seed(sessionState())
    const app = buildTestApp((instance) => {
      registerRoutes(instance, {
        version: '0.0.0',
        replay: async () => [],
        subscribe: () => () => {},
        sessions: test.deps,
      })
    })
    const res = await call(app, 'GET', '/api/v1/sessions')
    expect(res.statusCode).toBe(200)
    expect((res.json() as { items: unknown[] }).items).toHaveLength(1)
  })
})

// Card V-F (audit's sent-attachment data gap): the send route enriches each
// referenced attachment id into {id, name, mediaType} from the upload store,
// so `turn.started.input.attachments` carries the real file for the sent
// cards; an unknown id keeps the R7 rejection (specs/turn/SPEC.md: 400
// INVALID_ATTACHMENTS — the card's "404 ATTACHMENT_NOT_FOUND" names a code
// this contract never had).
describe('POST /api/v1/sessions/:id/messages attachment enrichment (card V-F)', () => {
  it('emits turn.started input attachments as {id, name, mediaType} for stored uploads', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const upload = await test.uploads.save({ name: '截图.png', mediaType: 'image/png', data: new Uint8Array([1, 2]) })
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', {
      text: '看这个',
      attachments: [upload.id],
    })
    expect(res.statusCode).toBe(201)
    expect(test.sessions.started[0]?.input.attachments).toEqual([
      { id: upload.id, name: '截图.png', mediaType: 'image/png' },
    ])
  })

  it('still rejects an unknown attachment id with 400 INVALID_ATTACHMENTS (R7, unchanged)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', {
      text: '看这个',
      attachments: ['at_missing'],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ATTACHMENTS')
    expect(test.sessions.started).toHaveLength(0)
  })
})
