import { describe, expect, it } from 'vitest'

import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'

import type { ToolContext } from '../tools/types.js'
import { MEMORY_TEXT_MAX_CHARS } from './keys.js'
import { MEMORY_INJECTION_MAX_ENTRIES } from './prompt.js'
import { MEMORY_TOOL_DESCRIPTION, createMemoryTool } from './tool.js'

/**
 * S-09 tool examples (specs/memory/SPEC.md E1, E3, E4, E7, E8, E12, E13):
 * the `memory` tool as the only model-side write entry, with the session
 * boundary enforced inside the tool (R6) and the write+workspace capability
 * (R5).
 */

const BASE_MS = Date.parse('2026-12-01T08:00:00.000Z')
const ROOT = '/ws/root'

interface World {
  store: FakeStorePort
  clock: FakeClock
  ctx: ToolContext
  withSession(sessionId: string): ToolContext
  withRoot(workspaceRoot: string): ToolContext
  tool: ReturnType<typeof createMemoryTool>
}

function makeWorld(sessionId = 'sA', workspaceRoot = ROOT): World {
  const store = new FakeStorePort()
  const clock = new FakeClock(BASE_MS)
  const base = {
    turnId: 't_test',
    callId: 'c_test',
    workspaceRoot,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: {
      fs: new FakeFsPort(),
      exec: new FakeExecPort(),
      http: new FakeHttpPort(),
      store,
    },
  }
  return {
    store,
    clock,
    ctx: { ...base, sessionId },
    withSession: (id: string) => ({ ...base, sessionId: id }),
    withRoot: (root: string) => ({ ...base, sessionId, workspaceRoot: root }),
    tool: createMemoryTool(clock),
  }
}

function failCode(result: { ok: boolean; error?: { code: string } }): string {
  if (result.ok) throw new Error('expected the tool call to fail')
  return result.error?.code ?? ''
}

describe('memory tool (S-09)', () => {
  it('declares the write+workspace capability and the fixed description (R5)', () => {
    const { tool } = makeWorld()
    expect(tool.name).toBe('memory')
    expect(tool.capability).toEqual({ effect: 'write', scope: 'workspace' })
    expect(tool.description).toBe(MEMORY_TOOL_DESCRIPTION)
  })

  it('add (project scope) stores the entry and reports the E1 output shape', async () => {
    const { ctx, store, tool } = makeWorld()
    const result = await tool.execute(
      { action: 'add', text: 'Deploy uses pnpm, not npm', scope: 'project' },
      ctx,
    )
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    const output = result.output as { id: string; scope: string; createdAt: string }
    expect(output.scope).toBe('project')
    expect(output.createdAt).toBe(new Date(BASE_MS).toISOString())
    expect(output.id).toMatch(/^mem_[0-9a-z]{12}$/)
    const keys = await store.list('memory/')
    expect(keys).toEqual([`memory/project/${encodeURIComponent(ROOT)}/${output.id}`])
    const stored = (await store.get(keys[0] ?? '')) as Record<string, unknown>
    expect(stored['scope']).toBe('project')
    expect(stored['sessionId']).toBeNull()
    expect(stored['workspaceRoot']).toBe(ROOT)
    expect(tool.target?.({ action: 'add', text: 'x', scope: 'project' })).toBe('add')
    expect(tool.summarize?.(result.output)).toBe(`added project memory ${output.id}`)
  })

  it('add binds session scope to the calling session and global to nobody', async () => {
    const { ctx, store, tool } = makeWorld()
    const sessionEntry = await tool.execute(
      { action: 'add', text: 'draft', scope: 'session' },
      ctx,
    )
    if (!sessionEntry.ok) throw new Error('expected ok')
    const sessionId = (sessionEntry.output as { id: string }).id
    const globalEntry = await tool.execute({ action: 'add', text: 'fact', scope: 'global' }, ctx)
    if (!globalEntry.ok) throw new Error('expected ok')
    const globalId = (globalEntry.output as { id: string }).id
    expect(await store.list(`memory/session/sA/`)).toEqual([`memory/session/sA/${sessionId}`])
    const storedSession = (await store.get(`memory/session/sA/${sessionId}`)) as Record<string, unknown>
    expect(storedSession['sessionId']).toBe('sA')
    expect(storedSession['workspaceRoot']).toBeNull()
    expect(await store.list('memory/global/')).toEqual([`memory/global/${globalId}`])
  })

  it('generated ids collide never: the store never sees a duplicate key', async () => {
    const { ctx, store, tool } = makeWorld()
    for (let i = 0; i < 50; i += 1) {
      const result = await tool.execute({ action: 'add', text: `m${i}`, scope: 'global' }, ctx)
      if (!result.ok) throw new Error('expected ok')
    }
    expect(await store.list('memory/global/')).toHaveLength(50)
  })

  it('a session cannot list another session’s session entries (E3)', async () => {
    const { tool, withSession } = makeWorld('sA')
    const added = await tool.execute({ action: 'add', text: '临时草稿', scope: 'session' }, withSession('sA'))
    if (!added.ok) throw new Error('expected ok')
    const listB = await tool.execute({ action: 'list' }, withSession('sB'))
    if (!listB.ok) throw new Error('expected ok')
    const output = listB.output as { memories: Array<{ id: string }>; truncated: boolean }
    expect(output.truncated).toBe(false)
    expect(output.memories).toEqual([])
    expect(tool.summarize?.(listB.output)).toBe('listed 0 memories')
  })

  it('a session cannot update or delete another session’s entry id (E4)', async () => {
    const { store, tool, withSession } = makeWorld('sA')
    const added = await tool.execute({ action: 'add', text: 'draft', scope: 'session' }, withSession('sA'))
    if (!added.ok) throw new Error('expected ok')
    const id = (added.output as { id: string }).id
    const leaked = await tool.execute({ action: 'delete', id }, withSession('sB'))
    expect(leaked.ok).toBe(false)
    expect(failCode(leaked)).toBe('MEMORY_NOT_FOUND')
    const updated = await tool.execute(
      { action: 'update', id, text: 'hijack' },
      withSession('sB'),
    )
    expect(updated.ok).toBe(false)
    expect(failCode(updated)).toBe('MEMORY_NOT_FOUND')
    expect(await store.list(`memory/session/sA/`)).toHaveLength(1)
  })

  it('update keeps createdAt and refreshes updatedAt (E7)', async () => {
    const { clock, store, tool, ctx } = makeWorld()
    const added = await tool.execute(
      { action: 'add', text: 'Deploy uses pnpm, not npm', scope: 'project' },
      ctx,
    )
    if (!added.ok) throw new Error('expected ok')
    const id = (added.output as { id: string }).id
    const createdAt = (added.output as { createdAt: string }).createdAt
    clock.advance(1000)
    const updated = await tool.execute(
      { action: 'update', id, text: 'Deploy uses pnpm and turbo' },
      ctx,
    )
    if (!updated.ok) throw new Error('expected ok')
    expect(updated.output).toEqual({ id, updatedAt: new Date(BASE_MS + 1000).toISOString() })
    const keys = await store.list('memory/project/')
    const stored = (await store.get(keys[0] ?? '')) as Record<string, unknown>
    expect(stored['text']).toBe('Deploy uses pnpm and turbo')
    expect(stored['createdAt']).toBe(createdAt)
    expect(tool.summarize?.(updated.output)).toBe(`updated memory ${id}`)
  })

  it('delete succeeds once and then reports MEMORY_NOT_FOUND (E8)', async () => {
    const { store, tool, ctx } = makeWorld()
    const added = await tool.execute(
      { action: 'add', text: 'Deploy uses pnpm, not npm', scope: 'project' },
      ctx,
    )
    if (!added.ok) throw new Error('expected ok')
    const id = (added.output as { id: string }).id
    const first = await tool.execute({ action: 'delete', id }, ctx)
    if (!first.ok) throw new Error('expected ok')
    expect(first.output).toEqual({ id, deleted: true })
    expect(await store.list('memory/')).toEqual([])
    expect(tool.summarize?.(first.output)).toBe(`deleted memory ${id}`)
    const second = await tool.execute({ action: 'delete', id }, ctx)
    expect(second.ok).toBe(false)
    expect(failCode(second)).toBe('MEMORY_NOT_FOUND')
  })

  it('list returns all visible scopes ordered by createdAt ascending (E12)', async () => {
    const { clock, tool, ctx } = makeWorld()
    const added: string[] = []
    for (const spec of [
      { text: 'global fact', scope: 'global' },
      { text: 'project fact', scope: 'project' },
      { text: 'session fact', scope: 'session' },
    ] as const) {
      const result = await tool.execute({ action: 'add', ...spec }, ctx)
      if (!result.ok) throw new Error('expected ok')
      added.push((result.output as { id: string }).id)
      clock.advance(1000)
    }
    const list = await tool.execute({ action: 'list' }, ctx)
    if (!list.ok) throw new Error('expected ok')
    const output = list.output as { memories: Array<{ id: string; text: string; scope: string; createdAt: string; updatedAt: string }>; truncated: boolean }
    expect(output.truncated).toBe(false)
    expect(output.memories.map((memory) => memory.id)).toEqual(added)
    expect(output.memories[0]).toMatchObject({
      id: added[0],
      text: 'global fact',
      scope: 'global',
    })
    expect(tool.summarize?.(list.output)).toBe('listed 3 memories')
  })

  it('list honors the optional scope filter', async () => {
    const { tool, ctx, withRoot } = makeWorld()
    await tool.execute({ action: 'add', text: 'g', scope: 'global' }, ctx)
    await tool.execute({ action: 'add', text: 'p', scope: 'project' }, ctx)
    const list = await tool.execute({ action: 'list', scope: 'global' }, withRoot(ROOT))
    if (!list.ok) throw new Error('expected ok')
    const output = list.output as { memories: Array<{ scope: string }> }
    expect(output.memories.map((memory) => memory.scope)).toEqual(['global'])
  })

  it('project-scope add and list fail WORKSPACE_UNBOUND while unbound', async () => {
    const { tool, withRoot } = makeWorld('sA', '')
    const add = await tool.execute(
      { action: 'add', text: 'x', scope: 'project' },
      withRoot(''),
    )
    expect(add.ok).toBe(false)
    expect(failCode(add)).toBe('WORKSPACE_UNBOUND')
    const list = await tool.execute({ action: 'list', scope: 'project' }, withRoot(''))
    expect(list.ok).toBe(false)
    expect(failCode(list)).toBe('WORKSPACE_UNBOUND')
    const plain = await tool.execute({ action: 'list' }, withRoot(''))
    if (!plain.ok) throw new Error('expected ok')
    expect((plain.output as { memories: unknown[] }).memories).toEqual([])
  })

  it('the input schema enforces the action table and rejects owner fields (R6, E13)', () => {
    const { tool } = makeWorld()
    expect(
      tool.inputSchema.safeParse({ action: 'add', text: 'x'.repeat(MEMORY_TEXT_MAX_CHARS + 1), scope: 'global' })
        .success,
    ).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'add', text: 'x' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'add', scope: 'global' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'update', text: 'x' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'update', id: 'mem_x' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'delete' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'purge' }).success).toBe(false)
    expect(
      tool.inputSchema.safeParse({ action: 'add', text: 'x', scope: 'global', sessionId: 'sB' })
        .success,
    ).toBe(false)
    expect(tool.inputSchema.safeParse({ action: 'list', workspaceRoot: '/' }).success).toBe(false)
    expect(
      tool.inputSchema.safeParse({ action: 'add', text: 'x', scope: 'global' }).success,
    ).toBe(true)
    expect(MEMORY_INJECTION_MAX_ENTRIES).toBe(100)
  })
})
