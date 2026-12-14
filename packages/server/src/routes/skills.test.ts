import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { Skill, SkillList } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerSkillsRoutes } from './skills.js'
import type { SkillsListQuery, SkillsRouteDeps } from './skills.js'

/**
 * S-15 route contract for the skills domain: one positive and one negative
 * example per route — GET (list + `query` filter, malformed pagination →
 * 400 INVALID_QUERY), PATCH (`{enabled}` body; invalid body → 400
 * INVALID_BODY; unknown id → 404 SKILL_NOT_FOUND) and DELETE (204; builtin →
 * 409 SKILL_BUILTIN_CONFLICT; unknown id → 404 SKILL_NOT_FOUND).
 */

function skill(id: string, source: Skill['source'], enabled = true): Skill {
  return { id, name: `${id} name`, description: `The ${id} description.`, enabled, source, directory: `/skills/${id}` }
}

interface FakeState {
  skills: Skill[]
  /** Queued coded error for the next mutating call. */
  failWith: { code: string; message: string } | null
  lastListQuery: SkillsListQuery | undefined
}

function fakeDeps(state: FakeState): SkillsRouteDeps {
  const fail = (): never => {
    const failure = state.failWith
    state.failWith = null
    throw Object.assign(new Error(failure?.message ?? 'domain failure'), { code: failure?.code })
  }
  return {
    list: async (query) => {
      state.lastListQuery = query
      const needle = (query.query ?? '').toLowerCase()
      const items = state.skills.filter((item) =>
        needle === ''
          ? true
          : item.id.toLowerCase().includes(needle) ||
            item.name.toLowerCase().includes(needle) ||
            item.description.toLowerCase().includes(needle),
      )
      const start = query.cursor === undefined ? 0 : items.findIndex((item) => item.id === query.cursor) + 1
      const page = items.slice(start, start + query.limit)
      const last = page[page.length - 1]
      const list: SkillList = {
        items: page,
        nextCursor: start + query.limit < items.length && last !== undefined ? last.id : null,
      }
      return list
    },
    update: async (id, body) => {
      if (state.failWith !== null) fail()
      const found = state.skills.find((item) => item.id === id)
      if (found === undefined) {
        throw Object.assign(new Error(`skill '${id}' does not exist`), { code: 'SKILL_NOT_FOUND' })
      }
      found.enabled = body.enabled
      return found
    },
    transfer: {
      importDirectory: async (directory) => skill(directory, 'user'),
      discoverExternal: async () => [{ id: 'found', name: 'Found', description: 'd', directory: '/home/found', agent: 'Claude Code' }],
      exportEnabled: async () => ['a', 'b'],
    },
    remove: async (id) => {
      if (state.failWith !== null) fail()
      const index = state.skills.findIndex((item) => item.id === id)
      if (index === -1) {
        throw Object.assign(new Error(`skill '${id}' does not exist`), { code: 'SKILL_NOT_FOUND' })
      }
      state.skills.splice(index, 1)
    },
  }
}

function appWith(state: FakeState): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerSkillsRoutes(app, fakeDeps(state))
  return app
}

function seedState(): FakeState {
  return {
    skills: [skill('authoring-mcp-plugins', 'builtin'), skill('deploy-notes', 'user'), skill('infinia-features', 'builtin')],
    failWith: null,
    lastListQuery: undefined,
  }
}

describe('skills routes (S-15 技能 + S-08 DELETE)', () => {
  it('GET /api/v1/skills lists the skills with pagination fields', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/skills' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as SkillList
    expect(body.items.map((item) => item.id)).toEqual(['authoring-mcp-plugins', 'deploy-notes', 'infinia-features'])
    expect(body.nextCursor).toBeNull()
  })

  it('GET forwards the query filter and pagination to the service', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'GET', url: '/api/v1/skills?query=DEPLOY&limit=2' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as SkillList).items.map((item) => item.id)).toEqual(['deploy-notes'])
    expect(state.lastListQuery).toMatchObject({ query: 'DEPLOY', limit: 2 })
  })

  it('GET with a malformed limit answers 400 INVALID_QUERY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/skills?limit=many' })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_QUERY' } })
  })

  it('PATCH /api/v1/skills/:id flips enabled and returns the skill', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/skills/deploy-notes', payload: { enabled: false } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ id: 'deploy-notes', enabled: false })
    expect(state.skills.find((item) => item.id === 'deploy-notes')?.enabled).toBe(false)
  })

  it('PATCH with an invalid body answers 400 INVALID_BODY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/skills/deploy-notes', payload: { enabled: 'yes' } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'enabled' } } })
  })

  it('PATCH an unknown id answers 404 SKILL_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/skills/nope', payload: { enabled: true } })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'SKILL_NOT_FOUND' } })
  })

  it('DELETE /api/v1/skills/:id uninstalls a user skill with 204', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/skills/deploy-notes' })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    expect(state.skills.map((item) => item.id)).toEqual(['authoring-mcp-plugins', 'infinia-features'])
  })

  it('DELETE a builtin id answers 409 SKILL_BUILTIN_CONFLICT (S-08 E9)', async () => {
    const state = seedState()
    // The service refuses builtins with this coded error; the route maps it.
    state.failWith = { code: 'SKILL_BUILTIN_CONFLICT', message: 'skill ships with the application' }
    const app = appWith(state)
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/skills/infinia-features' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: 'SKILL_BUILTIN_CONFLICT' } })
    expect(state.skills.map((item) => item.id)).toContain('infinia-features')
  })

  it('DELETE an unknown id answers 404 SKILL_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/skills/nope' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'SKILL_NOT_FOUND' } })
  })

  it('imports, discovers and exports through the transfer service (specs/skills R14–R16)', async () => {
    const app = appWith(seedState())
    const imported = await app.inject({ method: 'POST', url: '/api/v1/skills/import', payload: { directory: '/downloads/review' } })
    expect(imported.statusCode).toBe(200)
    expect(imported.json()).toMatchObject({ id: '/downloads/review', source: 'user' })
    const bad = await app.inject({ method: 'POST', url: '/api/v1/skills/import', payload: {} })
    expect(bad.statusCode).toBe(400)
    const found = await app.inject({ method: 'GET', url: '/api/v1/skills/discover' })
    expect(found.statusCode).toBe(200)
    expect(found.json()).toEqual({ items: [{ id: 'found', name: 'Found', description: 'd', directory: '/home/found', agent: 'Claude Code' }] })
    const exported = await app.inject({ method: 'POST', url: '/api/v1/skills/export', payload: { directory: '/agents' } })
    expect(exported.statusCode).toBe(200)
    expect(exported.json()).toEqual({ exported: ['a', 'b'], directory: '/agents' })
  })
})
