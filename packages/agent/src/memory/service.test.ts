import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'
import type { JsonValue } from '@infinia/v2-protocol'

import { MemoryError } from './errors.js'
import {
  globalMemoryKey,
  projectMemoryKey,
  sessionMemoryKey,
  sessionMemoryPrefix,
} from './keys.js'
import type { MemoryEntry, MemoryScope } from './keys.js'
import { MemoryService } from './service.js'

/**
 * S-09 examples for the entry service (specs/memory/SPEC.md): CRUD, the three
 * scopes, HTTP reachability after a rebind, list filtering/pagination, the
 * injection block (E2/E9/E10) and the session cascade (R9/E11).
 */

const BASE_MS = Date.parse('2026-12-01T08:00:00.000Z')
const ROOT_A = '/ws/root-a'
const ROOT_B = '/ws/root-b'

interface World {
  store: FakeStorePort
  clock: FakeClock
  service: MemoryService
  setRoot(root: string | null): void
}

function makeWorld(root: string | null = ROOT_A): World {
  const store = new FakeStorePort()
  const clock = new FakeClock(BASE_MS)
  let boundRoot: string | null = root
  const service = new MemoryService({
    store,
    clock,
    workspaceRoot: async () => boundRoot,
  })
  return { store, clock, service, setRoot: (next) => { boundRoot = next } }
}

/** Seeds one raw entry directly into the store (bypassing id generation). */
function seed(
  world: World,
  entry: MemoryEntry,
  key: string,
): void {
  world.store.set(key, entry as unknown as JsonValue)
}

function entryOf(
  id: string,
  text: string,
  scope: MemoryEntry['scope'],
  createdAt: string,
  owners: { sessionId?: string; workspaceRoot?: string } = {},
): MemoryEntry {
  return {
    id,
    text,
    scope,
    sessionId: owners.sessionId ?? null,
    workspaceRoot: owners.workspaceRoot ?? null,
    createdAt,
    updatedAt: createdAt,
  }
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

describe('MemoryService (S-09)', () => {
  // --- create (增) -----------------------------------------------------------

  it('create stores a project entry under the encoded bound root (E1 storage shape)', async () => {
    const { store, service } = makeWorld()
    const created = await service.create({ text: 'Deploy uses pnpm, not npm', scope: 'project' })
    expect(created.text).toBe('Deploy uses pnpm, not npm')
    expect(created.scope).toBe('project')
    expect(created.sessionId).toBeNull()
    expect(created.workspaceRoot).toBe(ROOT_A)
    expect(created.createdAt).toBe(iso(BASE_MS))
    expect(created.updatedAt).toBe(created.createdAt)
    expect(created.id).toMatch(/^mem_[0-9a-z]{12}$/)
    const stored = await store.get(projectMemoryKey(ROOT_A, created.id))
    expect(stored).toEqual(created)
  })

  it('create stores a session entry owned by the given sessionId', async () => {
    const { store, service } = makeWorld()
    const created = await service.create({
      text: '临时草稿',
      scope: 'session',
      sessionId: 'sA',
    })
    expect(created.sessionId).toBe('sA')
    expect(created.workspaceRoot).toBeNull()
    const stored = await store.get(sessionMemoryKey('sA', created.id))
    expect(stored).toEqual(created)
  })

  it('create stores a global entry with both owners null', async () => {
    const { store, service } = makeWorld()
    const created = await service.create({ text: 'Likes concise answers', scope: 'global' })
    expect(created.sessionId).toBeNull()
    expect(created.workspaceRoot).toBeNull()
    const stored = await store.get(globalMemoryKey(created.id))
    expect(stored).toEqual(created)
  })

  it('create rejects scope session without sessionId (E5 body shape)', async () => {
    const { service } = makeWorld()
    await expect(service.create({ text: 'x', scope: 'session' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'sessionId',
    })
  })

  it('create rejects sessionId on global scope', async () => {
    const { service } = makeWorld()
    await expect(
      service.create({ text: 'x', scope: 'global', sessionId: 'sA' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'sessionId' })
  })

  it('create rejects a 2001-char text and whitespace-only text', async () => {
    const { service } = makeWorld()
    await expect(
      service.create({ text: 'x'.repeat(2001), scope: 'global' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'text' })
    await expect(service.create({ text: '   ', scope: 'global' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'text',
    })
  })

  it('create on project scope while unbound fails WORKSPACE_UNBOUND and writes nothing (E6)', async () => {
    const world = makeWorld(null)
    await expect(
      world.service.create({ text: 'x', scope: 'project' }),
    ).rejects.toBeInstanceOf(MemoryError)
    await expect(
      world.service.create({ text: 'x', scope: 'project' }),
    ).rejects.toMatchObject({ code: 'WORKSPACE_UNBOUND' })
    expect(await world.store.list('memory/')).toEqual([])
  })

  it('create rejects unknown fields and unknown scope', async () => {
    const { service } = makeWorld()
    await expect(
      service.create({ text: 'x', scope: 'global', workspaceRoot: '/elsewhere' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
    await expect(service.create({ text: 'x', scope: 'galaxy' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
    })
  })

  // --- list (查) -------------------------------------------------------------

  it('list returns the visible universe ordered by createdAt ascending (E12)', async () => {
    const { clock, service } = makeWorld()
    const global = await service.create({ text: 'g', scope: 'global' })
    clock.advance(1000)
    const project = await service.create({ text: 'p', scope: 'project' })
    clock.advance(1000)
    const session = await service.create({ text: 's', scope: 'session', sessionId: 'sA' })
    const page = await service.list({ sessionId: 'sA' })
    expect(page.items.map((entry) => entry.id)).toEqual([global.id, project.id, session.id])
    expect(page.nextCursor).toBeNull()
  })

  it('list scope=project filters by the currently bound root only', async () => {
    const { service, setRoot } = makeWorld(ROOT_A)
    const inA = await service.create({ text: 'a', scope: 'project' })
    setRoot(ROOT_B)
    const inB = await service.create({ text: 'b', scope: 'project' })
    setRoot(ROOT_A)
    expect((await service.list({ scope: 'project' })).items).toEqual([inA])
    setRoot(ROOT_B)
    expect((await service.list({ scope: 'project' })).items).toEqual([inB])
  })

  it('list with scope omitted returns session entries only when sessionId matches', async () => {
    const { clock, service } = makeWorld()
    await service.create({ text: 'mine', scope: 'session', sessionId: 'sA' })
    clock.advance(1000)
    await service.create({ text: 'other', scope: 'session', sessionId: 'sB' })
    clock.advance(1000)
    await service.create({ text: 'shared', scope: 'global' })
    const anonymous = await service.list()
    expect(anonymous.items.map((entry) => entry.scope)).toEqual(['global'])
    const named = await service.list({ sessionId: 'sB' })
    expect(named.items.map((entry) => entry.text)).toEqual(['other', 'shared'])
  })

  it('list scope=session without sessionId fails INVALID_QUERY', async () => {
    const { service } = makeWorld()
    await expect(service.list({ scope: 'session' })).rejects.toMatchObject({
      code: 'INVALID_QUERY',
      path: 'sessionId',
    })
    // The wire can send any string (the route forwards raw query params), so
    // the service defends behind the typed surface too.
    await expect(
      service.list({ scope: 'galaxy' as unknown as MemoryScope }),
    ).rejects.toMatchObject({
      code: 'INVALID_QUERY',
      path: 'scope',
    })
  })

  it('list paginates with the id cursor and reports the page end (R5)', async () => {
    const { clock, service } = makeWorld()
    const ids: string[] = []
    for (let i = 0; i < 3; i += 1) {
      const created = await service.create({ text: `m${i}`, scope: 'global' })
      ids.push(created.id)
      clock.advance(1000)
    }
    const first = await service.list({ limit: 2 })
    expect(first.items.map((entry) => entry.id)).toEqual([ids[0], ids[1]])
    expect(first.nextCursor).toBe(ids[1])
    const second = await service.list({ limit: 2, cursor: ids[1] })
    expect(second.items.map((entry) => entry.id)).toEqual([ids[2]])
    expect(second.nextCursor).toBeNull()
  })

  // --- update (改) / remove (删) ----------------------------------------------

  it('updateText changes only the text and refreshes updatedAt (E7)', async () => {
    const { clock, store, service } = makeWorld()
    const created = await service.create({ text: 'Deploy uses pnpm, not npm', scope: 'project' })
    clock.advance(1000)
    const updated = await service.updateText(created.id, { text: 'Deploy uses pnpm and turbo' })
    expect(updated.id).toBe(created.id)
    expect(updated.text).toBe('Deploy uses pnpm and turbo')
    expect(updated.createdAt).toBe(created.createdAt)
    expect(updated.updatedAt).toBe(iso(BASE_MS + 1000))
    expect(updated.updatedAt > updated.createdAt).toBe(true)
    const stored = await store.get(projectMemoryKey(ROOT_A, created.id))
    expect(stored).toEqual(updated)
  })

  it('updateText on an unknown id fails MEMORY_NOT_FOUND', async () => {
    const { service } = makeWorld()
    await expect(
      service.updateText('mem_missing0001', { text: 'x' }),
    ).rejects.toMatchObject({ code: 'MEMORY_NOT_FOUND' })
  })

  it('updateText on a project entry from a previous binding fails MEMORY_NOT_FOUND', async () => {
    const { service, setRoot } = makeWorld(ROOT_A)
    const created = await service.create({ text: 'a', scope: 'project' })
    setRoot(ROOT_B)
    await expect(
      service.updateText(created.id, { text: 'x' }),
    ).rejects.toMatchObject({ code: 'MEMORY_NOT_FOUND' })
  })

  it('remove deletes the entry; an unknown id fails MEMORY_NOT_FOUND', async () => {
    const { store, service } = makeWorld()
    const created = await service.create({ text: 'gone', scope: 'global' })
    await service.remove(created.id)
    expect(await store.get(globalMemoryKey(created.id))).toBeNull()
    await expect(service.remove(created.id)).rejects.toMatchObject({
      code: 'MEMORY_NOT_FOUND',
    })
  })

  it('remove on a project entry from a previous binding fails MEMORY_NOT_FOUND', async () => {
    const { store, service, setRoot } = makeWorld(ROOT_A)
    const created = await service.create({ text: 'a', scope: 'project' })
    setRoot(null)
    await expect(service.remove(created.id)).rejects.toMatchObject({
      code: 'MEMORY_NOT_FOUND',
    })
    expect(await store.get(projectMemoryKey(ROOT_A, created.id))).not.toBeNull()
  })

  // --- cascade (R9/E11) --------------------------------------------------------

  it('deleteSessionMemories removes only that session’s entries', async () => {
    const { store, service } = makeWorld()
    const session = await service.create({ text: 's', scope: 'session', sessionId: 'sA' })
    await service.create({ text: 'other', scope: 'session', sessionId: 'sB' })
    const project = await service.create({ text: 'p', scope: 'project' })
    await service.deleteSessionMemories('sA')
    expect(await store.get(sessionMemoryKey('sA', session.id))).toBeNull()
    expect(await store.list(sessionMemoryPrefix('sA'))).toEqual([])
    expect(await store.list(sessionMemoryPrefix('sB'))).toHaveLength(1)
    expect(await store.get(projectMemoryKey(ROOT_A, project.id))).toEqual(project)
  })

  // --- injection (R7/E2/E9/E10) ------------------------------------------------

  it('promptMemories renders the fixed block oldest-first (E2 snapshot)', async () => {
    const world = makeWorld(ROOT_A)
    seed(
      world,
      entryOf('mem_g10000000001', 'Likes concise answers', 'global', iso(BASE_MS)),
      globalMemoryKey('mem_g10000000001'),
    )
    seed(
      world,
      entryOf('mem_p10000000001', 'Deploy uses pnpm, not npm', 'project', iso(BASE_MS + 1000), {
        workspaceRoot: ROOT_A,
      }),
      projectMemoryKey(ROOT_A, 'mem_p10000000001'),
    )
    const block = await world.service.promptMemories('sA', ROOT_A)
    expect(block).toBe(
      [
        '## Memory',
        '',
        'Saved memories, oldest first. Each line starts with the memory id; use the `memory` tool to update or delete them.',
        '',
        '- [mem_g10000000001] Likes concise answers',
        '- [mem_p10000000001] Deploy uses pnpm, not npm',
      ].join('\n'),
    )
  })

  it('promptMemories truncates at 100 entries with an omission line (E9)', async () => {
    const world = makeWorld(ROOT_A)
    const ids: string[] = []
    for (let i = 0; i < 120; i += 1) {
      const id = `mem_${i.toString(36).padStart(12, '0')}`
      ids.push(id)
      seed(
        world,
        entryOf(id, `memo item ${i}`, 'global', iso(BASE_MS + i * 1000)),
        globalMemoryKey(id),
      )
    }
    const block = await world.service.promptMemories('sA', ROOT_A)
    const lines = block.split('\n')
    const entryLines = lines.filter((line) => line.startsWith('- ['))
    expect(entryLines).toHaveLength(100)
    expect(entryLines[0]).toBe(`- [${ids[0]}] memo item 0`)
    expect(entryLines[99]).toBe(`- [${ids[99]}] memo item 99`)
    expect(lines[lines.length - 1]).toBe('... (20 more memories omitted)')
    expect(block.length).toBeLessThanOrEqual(16384)
    expect(block).not.toContain(ids[100])
  })

  it('promptMemories enforces the 16 KiB budget with long entries', async () => {
    const world = makeWorld(ROOT_A)
    for (let i = 0; i < 10; i += 1) {
      const id = `mem_${i.toString(36).padStart(12, '0')}`
      seed(
        world,
        entryOf(id, 'x'.repeat(2000), 'global', iso(BASE_MS + i * 1000)),
        globalMemoryKey(id),
      )
    }
    const block = await world.service.promptMemories('sA', ROOT_A)
    expect(block.length).toBeLessThanOrEqual(16384)
    expect(block).toContain('... (')
    expect(block).toContain('- [mem_000000000000]')
  })

  it('promptMemories returns an empty string when nothing is visible', async () => {
    const { service } = makeWorld(null)
    expect(await service.promptMemories('sA', '')).toBe('')
  })

  it('promptMemories shows a session entry only to its owning session (E10)', async () => {
    const world = makeWorld(ROOT_A)
    await world.service.create({ text: 'sA only', scope: 'session', sessionId: 'sA' })
    expect(await world.service.promptMemories('sA', ROOT_A)).toContain('- [')
    expect(await world.service.promptMemories('sB', ROOT_A)).toBe('')
  })

  // --- id generation (R2) ------------------------------------------------------

  it('generated ids match the mem_ + 12 base36 shape and never repeat', async () => {
    const { service } = makeWorld()
    const ids = new Set<string>()
    for (let i = 0; i < 200; i += 1) {
      const created = await service.create({ text: `m${i}`, scope: 'global' })
      expect(created.id).toMatch(/^mem_[0-9a-z]{12}$/)
      ids.add(created.id)
    }
    expect(ids.size).toBe(200)
  })
})
