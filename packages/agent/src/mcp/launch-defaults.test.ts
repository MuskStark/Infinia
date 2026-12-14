/*
 * E33 (specs/mcp R36, card R9.8): the launch configuration of a stored server
 * record. The official filesystem server refuses to operate without allowed
 * directories, so a record that names it and gives none gets the host's
 * default directory appended at launch; every other record — and the same
 * record when the host provides no default — is passed through untouched.
 *
 * E16 (specs/packages R10, card R10.3): a package server (R6-shaped id)
 * whose entry is a `.mjs` / `.js` / `.cjs` file launches through the host's
 * Node; other entries, and every record without a usable host Node, launch
 * as written.
 */
import { describe, expect, it } from 'vitest'

import { FILESYSTEM_SERVER_PACKAGES, configOf, needsFilesystemDirectory } from './launch-defaults.js'
import { StoredMcpServerSchema } from './service.js'

const FILESYSTEM = '@modelcontextprotocol/server-filesystem'
const DEFAULT = '/defaults/filesystem'

function stored(overrides: Record<string, unknown> = {}) {
  return StoredMcpServerSchema.parse({
    id: 'm-1',
    name: 'files',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', FILESYSTEM],
    enabled: true,
    ...overrides,
  })
}

describe('needsFilesystemDirectory (R36)', () => {
  it.each([
    ['npx', ['-y', FILESYSTEM], true, 'the npm package, nothing after it'],
    ['npx', ['-y', `${FILESYSTEM}@1.1.0`], true, 'a versioned package name'],
    ['npx', ['-y', FILESYSTEM, '--read-only'], true, 'only options after the package'],
    ['uvx', ['mcp-server-filesystem'], true, 'the Python package'],
    ['mcp-server-filesystem', [], true, 'the package is the command itself'],
    ['npx', ['-y', FILESYSTEM, '/a'], false, 'a directory is given'],
    ['npx', ['-y', FILESYSTEM, '--transport', 'stdio'], false, 'a bare word after the package counts as a directory'],
    ['npx', ['-y', '@modelcontextprotocol/server-memory'], false, 'another server'],
    ['./echo.js', ['--x'], false, 'an unrelated command'],
  ])('%s %j → %s (%s)', (command, args, expected) => {
    expect(needsFilesystemDirectory(command, args)).toBe(expected)
  })

  it('names the two official filesystem servers', () => {
    expect([...FILESYSTEM_SERVER_PACKAGES]).toEqual([FILESYSTEM, 'mcp-server-filesystem'])
  })
})

describe('configOf (R36)', () => {
  it('appends the default directory to a filesystem server that names none; the record is not mutated', () => {
    const record = stored()
    const config = configOf(record, DEFAULT)
    expect(config).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', FILESYSTEM, DEFAULT] })
    expect(record.args).toEqual(['-y', FILESYSTEM])
  })

  it('passes the record through untouched without a default directory', () => {
    expect(configOf(stored(), null)).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', FILESYSTEM] })
  })

  it('never appends to a server that has directories, nor to another server', () => {
    const given = configOf(stored({ args: ['-y', FILESYSTEM, '/a'] }), DEFAULT)
    expect(given.args).toEqual(['-y', FILESYSTEM, '/a'])
    const other = configOf(stored({ command: './echo.js', args: ['--x'] }), DEFAULT)
    expect(other.args).toEqual(['--x'])
  })

  it('keeps an http record as it is (url, headers)', () => {
    const record = StoredMcpServerSchema.parse({
      id: 'm-2',
      name: 'web',
      transport: 'http',
      url: 'https://example.com/mcp',
      headers: { Authorization: 'Bearer x' },
      enabled: true,
    })
    expect(configOf(record, DEFAULT)).toEqual({
      transport: 'http',
      url: 'https://example.com/mcp',
      headers: { Authorization: 'Bearer x' },
    })
  })
})

describe('configOf package entries (specs/packages R10, E16)', () => {
  const NODE = process.execPath
  const ENTRY = '/data/packages/app.infinia.doc-tools/mcp/writer.mjs'

  it('E16 a script entry (.mjs) runs through the host node: command = the executable, args = entry + manifest args', () => {
    const record = stored({ id: 'pkg-doc-tools-writer', command: ENTRY, args: ['--quiet'] })
    expect(configOf(record, null, NODE)).toEqual({
      transport: 'stdio',
      command: NODE,
      args: [ENTRY, '--quiet'],
    })
    // The record itself is never rewritten.
    expect(record.command).toBe(ENTRY)
  })

  it('E16 an entry without a script extension (bin/tool) is executed directly', () => {
    const command = '/data/packages/app.infinia.doc-tools/bin/tool'
    const record = stored({ id: 'pkg-doc-tools-writer', command, args: ['--quiet'] })
    expect(configOf(record, null, NODE)).toEqual({ transport: 'stdio', command, args: ['--quiet'] })
  })

  it('E16 a user-created server (id not pkg- shaped) launches as written', () => {
    const record = stored({ command: '/data/echo.js', args: ['--x'] })
    expect(configOf(record, null, NODE)).toEqual({ transport: 'stdio', command: '/data/echo.js', args: ['--x'] })
  })

  it('without a usable host node — absent, null, empty — a script entry launches as written', () => {
    const record = stored({ id: 'pkg-doc-tools-writer', command: ENTRY, args: ['--quiet'] })
    expect(configOf(record, null)).toEqual({ transport: 'stdio', command: ENTRY, args: ['--quiet'] })
    expect(configOf(record, null, null)).toEqual({ transport: 'stdio', command: ENTRY, args: ['--quiet'] })
    expect(configOf(record, null, '')).toEqual({ transport: 'stdio', command: ENTRY, args: ['--quiet'] })
  })
})
