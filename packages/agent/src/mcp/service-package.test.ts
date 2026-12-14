/*
 * Card R10.3, 〔2026-12-12 修订 · 复核〕: `upsertWithId` (specs/packages
 * R9/R12 — the installer registers its servers under their R6 runtime ids
 * and REPLACES them on an update) and `storedOf` (R14 — the stored record
 * the installer snapshots and restores). The R10 launch configuration is
 * covered in `launch-defaults.test.ts`; one case here checks the service
 * hands the host Node executable through to it.
 */
import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'
import type { CreateMcpServerBody } from '@infinia/v2-protocol'

import { MCP_SERVER_SEQ_KEY } from './service.js'
import { ToolRegistry } from '../tools/index.js'
import { McpServerService } from './service.js'
import { FakeRuntime, frameOf, setupService } from './testing.js'

const ENTRY = '/data/packages/app.infinia.doc-tools/mcp/writer.mjs'
const BODY: CreateMcpServerBody = { name: 'writer', transport: 'stdio', command: ENTRY, args: ['--quiet'] }

/** A service with the host Node provider bound — `setupService` cannot pass it. */
function setupWithNode(nodeExecutable: () => string): {
  service: McpServerService
  runtime: FakeRuntime
  store: FakeStorePort
} {
  const runtime = new FakeRuntime()
  const store = new FakeStorePort()
  const service = new McpServerService({
    store,
    clock: new FakeClock(0),
    registry: new ToolRegistry(),
    runtime,
    nodeExecutable,
  })
  return { service, runtime, store }
}

describe('McpServerService.upsertWithId (card R10.3, specs/packages R9/R12)', () => {
  it('creates the record under the given id with the same persist/apply/frame path', async () => {
    const { service, runtime, store, published } = setupService()
    const id = 'pkg-doc-tools-writer'
    const { server, event } = await service.upsertWithId(id, BODY)
    expect(server.id).toBe(id)
    expect(server.enabled).toBe(true)
    expect(server.status).toBe('connecting')
    expect(frameOf(event)).toEqual({ serverId: id, status: 'connecting' })
    expect(published).toContain(`mcp.server.updated:${id}:connecting`)
    expect(runtime.applied).toEqual([
      { serverId: id, config: { transport: 'stdio', command: ENTRY, args: ['--quiet'] }, enabled: true },
    ])
    expect(await store.get(`mcp/servers/item/${id}`)).toMatchObject({ id, name: 'writer' })
  })

  it('replaces an existing record wholesale and frames the replacement', async () => {
    const { service, store } = setupService()
    const id = 'pkg-doc-tools-writer'
    const first = await service.upsertWithId(id, BODY)
    expect(frameOf(first.event)).toEqual({ serverId: id, status: 'connecting' })
    const replacement = await service.upsertWithId(id, {
      name: 'writer2',
      transport: 'stdio',
      command: ENTRY,
      args: ['--loud'],
      enabled: false,
    })
    expect(replacement.server.name).toBe('writer2')
    expect(replacement.server.enabled).toBe(false)
    expect(frameOf(replacement.event)).toEqual({ serverId: id, status: 'disconnected' })
    expect(await store.get(`mcp/servers/item/${id}`)).toMatchObject({ id, name: 'writer2', args: ['--loud'] })
  })

  it('rejects ids outside the protocol grammar (S-07 R10) with path id', async () => {
    const { service } = setupService()
    await expect(service.upsertWithId('Pkg-Doc-Tools', BODY)).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'id' })
    await expect(service.upsertWithId('pkg_doc', BODY)).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'id' })
    await expect(service.upsertWithId('pkg doc', BODY)).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'id' })
    await expect(service.upsertWithId('', BODY)).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'id' })
    await expect(service.upsertWithId(`pkg-${'a'.repeat(64)}`, BODY)).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'id' })
  })

  it('still rejects a builtin id (R31) with path id', async () => {
    const { service } = setupService({ builtins: [{ id: 'b1', name: 'Excel' }] })
    await expect(service.upsertWithId('b1', BODY)).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'id' })
  })

  it('still rejects the builtin transport (R31) with path transport', async () => {
    const { service } = setupService()
    await expect(service.upsertWithId('pkg-doc-tools-writer', { name: 'x', transport: 'builtin' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'transport',
    })
  })

  it('a package script entry launches through the host node; the record keeps the entry (specs/packages R10)', async () => {
    const { service, runtime, store } = setupWithNode(() => process.execPath)
    const { server } = await service.upsertWithId('pkg-doc-tools-writer', BODY)
    expect(runtime.applied.at(-1)?.config).toEqual({
      transport: 'stdio',
      command: process.execPath,
      args: [ENTRY, '--quiet'],
    })
    expect(await store.get(`mcp/servers/item/${server.id}`)).toMatchObject({ command: ENTRY })
  })
})

describe('McpServerService.storedOf (card R10.3, specs/packages R14)', () => {
  it('returns the stored record of a known id', async () => {
    const { service } = setupService()
    const created = await service.create({ name: 'on', transport: 'stdio', command: 'a', args: ['--x'], enabled: false })
    const stored = await service.storedOf(created.server.id)
    expect(stored).toMatchObject({ id: created.server.id, name: 'on', command: 'a', args: ['--x'], enabled: false })
  })

  it('answers null for an unknown id', async () => {
    const { service } = setupService()
    expect(await service.storedOf('m-none')).toBeNull()
  })

  it('answers null for a builtin id (builtins are not stored, R31)', async () => {
    const { service } = setupService({ builtins: [{ id: 'b1', name: 'Excel' }] })
    expect(await service.storedOf('b1')).toBeNull()
  })
})

describe('McpServerService.create and the id sequence', () => {
  it('does not burn a sequence number when the body is rejected', async () => {
    const { service, store } = setupService()
    await service.create({ name: 'first', transport: 'stdio', command: 'a' })
    expect(await store.get(MCP_SERVER_SEQ_KEY)).toBe(1)
    await expect(service.create({ name: 'x', transport: 'builtin' })).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'transport' })
    expect(await store.get(MCP_SERVER_SEQ_KEY)).toBe(1)
    const next = await service.create({ name: 'second', transport: 'stdio', command: 'a' })
    expect(next.server.id).toBe('m-2')
  })
})
