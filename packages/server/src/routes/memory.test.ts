import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import { MemoryService } from '@infinia/v2-agent'
import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerMemoryRoutes } from './memory.js'
import type { MemoryRouteDeps } from './memory.js'

/**
 * S-09 HTTP contract (specs/memory/SPEC.md「HTTP 路由」, S-15 R5–R7): the four
 * memory routes with one positive and one error path each, wired to the real
 * `MemoryService` over an in-memory store — the seam the composition root
 * will use.
 */

const BASE_MS = Date.parse('2026-12-01T08:00:00.000Z')
const ROOT_A = '/ws/root-a'
const ROOT_B = '/ws/root-b'

interface World {
  app: ReturnType<typeof Fastify>
  store: FakeStorePort
  setRoot(root: string | null): void
  tick(ms?: number): void
}

function makeWorld(root: string | null = null): World {
  const store = new FakeStorePort()
  const clock = new FakeClock(BASE_MS)
  let boundRoot: string | null = root
  const service = new MemoryService({
    store,
    clock,
    workspaceRoot: async () => boundRoot,
  })
  const deps: MemoryRouteDeps = {
    list: (query) => service.list(query),
    create: (body) => service.create(body),
    updateText: (id, body) => service.updateText(id, body),
    remove: (id) => service.remove(id),
  }
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerMemoryRoutes(app, deps)
  return {
    app,
    store,
    setRoot: (next) => {
      boundRoot = next
    },
    tick: (ms = 1000) => clock.advance(ms),
  }
}

interface Created {
  id: string
  text: string
  scope: string
  sessionId: string | null
  workspaceRoot: string | null
  createdAt: string
  updatedAt: string
}

async function createEntry(world: World, body: Record<string, unknown>): Promise<Created> {
  world.tick()
  const response = await world.app.inject({ method: 'POST', url: '/api/v1/memory', payload: body })
  if (response.statusCode !== 201) {
    throw new Error(`seeding POST failed: ${String(response.statusCode)} ${response.body}`)
  }
  return response.json() as Created
}

describe('memory routes (S-09/S-15)', () => {
  // --- GET /api/v1/memory ------------------------------------------------------

  it('GET lists entries ordered by createdAt ascending with nextCursor', async () => {
    const world = makeWorld(ROOT_A)
    const first = await createEntry(world, { text: 'g', scope: 'global' })
    const second = await createEntry(world, { text: 'p', scope: 'project' })
    const third = await createEntry(world, { text: 's', scope: 'session', sessionId: 'sA' })
    const response = await world.app.inject({
      method: 'GET',
      url: `/api/v1/memory?sessionId=sA&limit=2`,
    })
    expect(response.statusCode).toBe(200)
    const body = response.json() as { items: Created[]; nextCursor: string | null }
    expect(body.items.map((entry) => entry.id)).toEqual([first.id, second.id])
    expect(body.nextCursor).toBe(second.id)
    const rest = await world.app.inject({
      method: 'GET',
      url: `/api/v1/memory?sessionId=sA&limit=2&cursor=${body.nextCursor}`,
    })
    expect((rest.json() as { items: Created[] }).items.map((entry) => entry.id)).toEqual([third.id])
    expect((rest.json() as { nextCursor: string | null }).nextCursor).toBeNull()
  })

  it('GET with scope=session and no sessionId fails 400 INVALID_QUERY', async () => {
    const world = makeWorld()
    const response = await world.app.inject({ method: 'GET', url: '/api/v1/memory?scope=session' })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { code: 'INVALID_QUERY', message: expect.any(String), details: { path: 'sessionId' } },
    })
  })

  // --- POST /api/v1/memory -----------------------------------------------------

  it('POST creates an entry and returns all seven fields as 201', async () => {
    const world = makeWorld(ROOT_A)
    const response = await world.app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { text: 'Deploy uses pnpm, not npm', scope: 'project' },
    })
    expect(response.statusCode).toBe(201)
    const created = response.json() as Created
    expect(created.text).toBe('Deploy uses pnpm, not npm')
    expect(created.scope).toBe('project')
    expect(created.sessionId).toBeNull()
    expect(created.workspaceRoot).toBe(ROOT_A)
    expect(created.createdAt).toBe(new Date(BASE_MS).toISOString())
    expect(created.updatedAt).toBe(created.createdAt)
    expect(created.id).toMatch(/^mem_[0-9a-z]{12}$/)
  })

  it('POST session scope without sessionId fails 400 INVALID_BODY at sessionId (E5)', async () => {
    const world = makeWorld()
    const response = await world.app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { text: 'x', scope: 'session' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('INVALID_BODY')
    expect(response.json().error.details).toEqual({ path: 'sessionId' })
  })

  it('POST global scope with sessionId fails 400 INVALID_BODY at sessionId', async () => {
    const world = makeWorld()
    const response = await world.app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { text: 'x', scope: 'global', sessionId: 'sA' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.details).toEqual({ path: 'sessionId' })
  })

  it('POST project scope while unbound fails 422 UNPROCESSABLE_WORKSPACE_UNBOUND (E6)', async () => {
    const world = makeWorld(null)
    const response = await world.app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { text: 'x', scope: 'project' },
    })
    expect(response.statusCode).toBe(422)
    expect(response.json().error.code).toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
    expect(await world.store.list('memory/')).toEqual([])
  })

  // --- PATCH /api/v1/memory/:id ------------------------------------------------

  it('PATCH changes only the text and refreshes updatedAt', async () => {
    const world = makeWorld(ROOT_A)
    const created = await createEntry(world, { text: 'old', scope: 'global' })
    world.tick()
    const response = await world.app.inject({
      method: 'PATCH',
      url: `/api/v1/memory/${created.id}`,
      payload: { text: 'new' },
    })
    expect(response.statusCode).toBe(200)
    const updated = response.json() as Created
    expect(updated.text).toBe('new')
    expect(updated.createdAt).toBe(created.createdAt)
    expect(updated.updatedAt > updated.createdAt).toBe(true)
  })

  it('PATCH an unknown id fails 404 MEMORY_NOT_FOUND', async () => {
    const world = makeWorld(ROOT_A)
    const response = await world.app.inject({
      method: 'PATCH',
      url: '/api/v1/memory/mem_missing0001',
      payload: { text: 'new' },
    })
    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe('MEMORY_NOT_FOUND')
  })

  // --- DELETE /api/v1/memory/:id -------------------------------------------------

  it('DELETE removes the entry with 204', async () => {
    const world = makeWorld(ROOT_A)
    const created = await createEntry(world, { text: 'gone', scope: 'global' })
    const response = await world.app.inject({
      method: 'DELETE',
      url: `/api/v1/memory/${created.id}`,
    })
    expect(response.statusCode).toBe(204)
    expect(await world.store.list('memory/')).toEqual([])
  })

  it('DELETE an unknown id fails 404 MEMORY_NOT_FOUND (no idempotency)', async () => {
    const world = makeWorld(ROOT_A)
    const response = await world.app.inject({
      method: 'DELETE',
      url: '/api/v1/memory/mem_missing0001',
    })
    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe('MEMORY_NOT_FOUND')
  })

  // --- rebinding makes old project entries unreachable (S-09 自定决策) ------------

  it('after a rebind the previous binding’s project entries are unlisted and undeletable', async () => {
    const world = makeWorld(ROOT_A)
    const created = await createEntry(world, { text: 'a', scope: 'project' })
    world.setRoot(ROOT_B)
    const listed = await world.app.inject({
      method: 'GET',
      url: '/api/v1/memory?scope=project',
    })
    expect((listed.json() as { items: Created[] }).items).toEqual([])
    const removed = await world.app.inject({
      method: 'DELETE',
      url: `/api/v1/memory/${created.id}`,
    })
    expect(removed.statusCode).toBe(404)
    expect(removed.json().error.code).toBe('MEMORY_NOT_FOUND')
  })
})
