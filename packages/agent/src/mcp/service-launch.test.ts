/*
 * E33 (specs/mcp R36, card R9.8) at the service: every occasion that turns a
 * stored record into a launch configuration — create, update, boot restore
 * and the `POST …/test` probe — gives the official filesystem server the
 * host's default directory when the record names none, and asks the host
 * for a directory only then. The stored record keeps what the user wrote.
 */
import { describe, expect, it, vi } from 'vitest'

import type { CreateMcpServerBody } from '@infinia/v2-protocol'

import { setupService } from './testing.js'

const FILESYSTEM = '@modelcontextprotocol/server-filesystem'
const DEFAULT = '/defaults/filesystem'
const RECORD: CreateMcpServerBody = { name: 'files', transport: 'stdio', command: 'npx', args: ['-y', FILESYSTEM] }
const LAUNCHED = ['-y', FILESYSTEM, DEFAULT]

describe('McpServerService launch configuration (R36, E33)', () => {
  it('create: the filesystem server without directories launches with the default one; the record keeps the user args', async () => {
    const directory = vi.fn(() => DEFAULT)
    const { service, runtime, store } = setupService({ filesystemDefaultDirectory: directory })
    const { server } = await service.create(RECORD)
    expect(runtime.applied.at(-1)?.config).toEqual({ transport: 'stdio', command: 'npx', args: LAUNCHED })
    expect(directory).toHaveBeenCalledTimes(1)
    expect(await store.get(`mcp/servers/item/${server.id}`)).toMatchObject({ args: ['-y', FILESYSTEM] })
  })

  it('the host is asked only for a filesystem server that names no directory', async () => {
    const directory = vi.fn(() => DEFAULT)
    const { service, runtime } = setupService({ filesystemDefaultDirectory: directory })
    await service.create({ ...RECORD, name: 'given', args: ['-y', FILESYSTEM, '/a'] })
    await service.create({ ...RECORD, name: 'echo', command: './echo.js', args: ['--x'] })
    expect(runtime.applied.map((entry) => entry.config.args)).toEqual([
      ['-y', FILESYSTEM, '/a'],
      ['--x'],
    ])
    expect(directory).not.toHaveBeenCalled()
  })

  it('update and boot restore go through the same launch configuration', async () => {
    const { service, runtime } = setupService({ filesystemDefaultDirectory: () => DEFAULT })
    const { server } = await service.create(RECORD)
    // A connection field changes: the new command line carries only options.
    await service.update(server.id, { args: ['-y', FILESYSTEM, '--read-only'] })
    expect(runtime.applied.at(-1)?.config.args).toEqual(['-y', FILESYSTEM, '--read-only', DEFAULT])
    runtime.applied.length = 0
    await service.restore()
    expect(runtime.applied.map((entry) => entry.config.args)).toEqual([['-y', FILESYSTEM, '--read-only', DEFAULT]])
  })

  it('the `POST …/test` probe launches the same configuration', async () => {
    const { service, runtime } = setupService({ filesystemDefaultDirectory: () => DEFAULT })
    const { server } = await service.create(RECORD)
    const probe = vi.spyOn(runtime, 'probe')
    await service.test(server.id)
    expect(probe).toHaveBeenCalledWith({ transport: 'stdio', command: 'npx', args: LAUNCHED })
  })

  it('without a host default — absent, or answering null — the record launches as written', async () => {
    const absent = setupService()
    await absent.service.create(RECORD)
    expect(absent.runtime.applied.at(-1)?.config.args).toEqual(['-y', FILESYSTEM])
    const none = setupService({ filesystemDefaultDirectory: () => null })
    await none.service.create(RECORD)
    expect(none.runtime.applied.at(-1)?.config.args).toEqual(['-y', FILESYSTEM])
  })
})
