import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'

import { createReadFileTool } from './files/read-file/index.js'
import { createWriteFileTool } from './files/write-file/index.js'
import { trimPortsFor } from './sandbox-ports.js'
import type { ToolContext } from './types.js'

/**
 * Sandbox port pruning (plan §3.5, card 核心补全 item 1): under `read-only`
 * the write/rename/run methods refuse at the port layer even when a user
 * rule has allowed the call; reads and the http/store passthroughs stay
 * intact; `workspace-write` and `full-access` keep everything open.
 */

const ROOT = '/ws'

function makePorts(): ToolContext['ports'] {
  return {
    fs: new FakeFsPort(),
    exec: new FakeExecPort(),
    http: new FakeHttpPort(),
    store: new FakeStorePort(),
  }
}

async function denyOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (error) {
    return (error as { code?: string }).code ?? '<no code>'
  }
  return '<resolved>'
}

describe('trimPortsFor — read-only', () => {
  it('keeps the fs read methods working', async () => {
    const ports = makePorts()
    ;(ports.fs as FakeFsPort).seedFile(ROOT, 'a.txt', 'hello')
    const trimmed = trimPortsFor(ports, 'read-only')

    await expect(trimmed.fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'hello' })
    await expect(trimmed.fs.readBytes(ROOT, 'a.txt')).resolves.toMatchObject({ truncated: false })
    await expect(trimmed.fs.listDir(ROOT, '.')).resolves.toHaveLength(1)
    await expect(trimmed.fs.stat(ROOT, 'a.txt')).resolves.toMatchObject({ kind: 'file' })
    await expect(trimmed.fs.normalize(ROOT, 'a.txt')).resolves.toBe('a.txt')
  })

  it('refuses fs writes and renames at the port layer with PERMISSION_DENIED', async () => {
    const trimmed = trimPortsFor(makePorts(), 'read-only')

    await expect(denyOf(trimmed.fs.writeFile(ROOT, 'a.txt', 'hi'))).resolves.toBe('PERMISSION_DENIED')
    await expect(denyOf(trimmed.fs.rename(ROOT, 'a.txt', 'b.txt'))).resolves.toBe('PERMISSION_DENIED')
  })

  it('refuses exec runs but keeps http and store usable', async () => {
    const trimmed = trimPortsFor(makePorts(), 'read-only')

    await expect(denyOf(trimmed.exec.run('ls', { env: {}, outputLimitBytes: 1024 }))).resolves.toBe('PERMISSION_DENIED')
    await expect(trimmed.http.fetch('http://example.test')).resolves.toMatchObject({ status: 200 })
    await trimmed.store.set('k', 'v')
    await expect(trimmed.store.get('k')).resolves.toBe('v')
  })

  it('denies write-file end to end even when a user rule allows it', async () => {
    // The permission layer would allow (rule); the pruned port is the fence.
    const ports = makePorts()
    const trimmed = trimPortsFor(ports, 'read-only')
    const ctx: ToolContext = {
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      workspaceRoot: ROOT,
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
      ports: trimmed,
    }
    const tool = createWriteFileTool()

    const result = await tool.execute(tool.inputSchema.parse({ path: 'a.txt', content: 'hi' }), ctx)

    expect(result).toEqual({
      ok: false,
      error: { code: 'PERMISSION_DENIED', message: expect.stringContaining('sandbox') },
    })
  })

  it('leaves reads unaffected: read-file still works under read-only', async () => {
    const ports = makePorts()
    ;(ports.fs as FakeFsPort).seedFile(ROOT, 'a.txt', 'line\nline2')
    const ctx: ToolContext = {
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      workspaceRoot: ROOT,
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
      ports: trimPortsFor(ports, 'read-only'),
    }
    const tool = createReadFileTool()

    const result = await tool.execute(tool.inputSchema.parse({ path: 'a.txt' }), ctx)

    expect(result).toEqual({
      ok: true,
      output: expect.objectContaining({ kind: 'text', path: 'a.txt', totalLines: 2 }),
    })
  })
})

describe('trimPortsFor — workspace-write and full-access', () => {
  it('keeps fs writes and exec available under workspace-write', async () => {
    const ports = makePorts()
    const trimmed = trimPortsFor(ports, 'workspace-write')

    await expect(trimmed.fs.writeFile(ROOT, 'a.txt', 'hi')).resolves.toMatchObject({ bytesWritten: 2 })
    await expect(trimmed.fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'hi' })
    await expect(trimmed.exec.run('echo hi', { env: {}, outputLimitBytes: 1024 })).resolves.toMatchObject({ exitCode: 0 })
  })

  it('keeps everything open under full-access', async () => {
    const ports = makePorts()
    const trimmed = trimPortsFor(ports, 'full-access')

    // The one thing full-access does not open: the project rules file (below).
    expect(trimmed.exec).toBe(ports.exec)
    await expect(trimmed.fs.writeFile(ROOT, 'a.txt', 'hi')).resolves.toBeTruthy()
    await expect(trimmed.exec.run('echo hi', { env: {}, outputLimitBytes: 1024 })).resolves.toMatchObject({ exitCode: 0 })
  })
})

describe('trimPortsFor — the project rules file is not writable through the tool ports', () => {
  // `.infinia/permissions.json` is where an allow-always decision lands and
  // what the next decision reads. A model that could write it would grant
  // itself the approvals; it changes only through the user's own decision.
  const FILE = '.infinia/permissions.json'
  const RULE = JSON.stringify({ version: 1, rules: [{ tool: 'run-command', decision: 'allow' }] })

  for (const sandbox of ['read-only', 'workspace-write', 'full-access'] as const) {
    it(`refuses every write to it under ${sandbox}, in any spelling`, async () => {
      const ports = makePorts()
      await ports.fs.writeFile(ROOT, 'granted.json', RULE)
      await ports.fs.writeFile(ROOT, FILE, RULE)
      const trimmed = trimPortsFor(ports, sandbox).fs
      // The case variants matter on a case-insensitive volume (the desktop's
      // default): the entry they create is the one the loader reads.
      const VARIANT = '.INFINIA/PERMISSIONS.JSON'
      for (const path of [FILE, `./${FILE}`, `.infinia/../${FILE}`, `${FILE}.tmp`, VARIANT, `${VARIANT}.tmp`]) {
        expect(await denyOf(trimmed.writeFile(ROOT, path, RULE)), `writeFile ${path}`).toBe('PERMISSION_DENIED')
        expect(await denyOf(trimmed.writeBytes(ROOT, path, new Uint8Array(4))), `writeBytes ${path}`).toBe('PERMISSION_DENIED')
      }
      expect(await denyOf(trimmed.rename(ROOT, 'granted.json', FILE))).toBe('PERMISSION_DENIED')
      expect(await denyOf(trimmed.rename(ROOT, FILE, 'elsewhere.json'))).toBe('PERMISSION_DENIED')
      expect(await denyOf(trimmed.remove(ROOT, FILE))).toBe('PERMISSION_DENIED')
    })
  }

  it('refuses the case variant on a fresh root, before the file exists', async () => {
    const ports = makePorts()
    const fs = trimPortsFor(ports, 'workspace-write').fs
    expect(await denyOf(fs.writeFile(ROOT, '.INFINIA/PERMISSIONS.JSON', RULE))).toBe('PERMISSION_DENIED')
    await expect(fs.readFile(ROOT, '.infinia/permissions.json')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('keeps the rest of the Infinia directory and the file readable', async () => {
    const ports = makePorts()
    await ports.fs.writeFile(ROOT, FILE, RULE)
    const fs = trimPortsFor(ports, 'workspace-write').fs
    await expect(fs.writeFile(ROOT, '.infinia/notes.json', '{}')).resolves.toBeTruthy()
    await expect(fs.readFile(ROOT, FILE)).resolves.toMatchObject({ content: RULE })
    await expect(fs.remove(ROOT, '.infinia/notes.json')).resolves.toBeUndefined()
  })
})
