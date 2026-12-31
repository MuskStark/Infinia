import { describe, expect, it } from 'vitest'

import { sha256Hex, utf8Encode } from '@infinia/v2-qrsync-protocol'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { FakeClock, FakeFsPort, FakeStorePort } from '@infinia/v2-protocol'
import type {
  FileBytesReadResult,
  FileReadResult,
  FileStat,
  FsEntry,
  FsPort,
  FsReadOptions,
  FsWriteResult,
} from '@infinia/v2-protocol'

import {
  APP_VERSION,
  payloadOf,
  UI_HTML,
  ROOT,
} from './qrsync-fixtures.js'
import { createQrsyncBuiltinDefinition } from './qrsync-server.js'

/**
 * The E19 commit race (specs/qrsync R7〔2026-12-29 补 · 安全审查〕): two
 * overlapping `save_commit`s whose listings both complete before either
 * publishes must both survive — the exclusive `link` publish turns the
 * loser's would-be overwrite into `ALREADY_EXISTS` and a recompute, instead
 * of the `rename` silently replacing the first received file. Kept beside
 * the save three-step tests in `qrsync-server.test.ts`.
 */

const HELLO_SHA = sha256Hex(utf8Encode('hello'))
const HELLO_B64 = 'aGVsbG8='
const WORLD_SHA = sha256Hex(utf8Encode('world'))
const WORLD_B64 = 'd29ybGQ='

/**
 * Holds the first `listDir` until a second one arrives, so both commits pick
 * the same name before either publishes. Everything is spelled out to the
 * inner fake (spreading drops its prototype methods).
 */
class RendezvousFs implements FsPort {
  private arrivals = 0
  private release: (() => void) | null = null

  constructor(private readonly inner: FakeFsPort) {}

  async listDir(root: string, path: string): Promise<FsEntry[]> {
    this.arrivals += 1
    if (this.arrivals === 1) await new Promise<void>((resolve) => (this.release = resolve))
    if (this.arrivals === 2) this.release?.()
    return this.inner.listDir(root, path)
  }

  readFile(root: string, path: string, options?: FsReadOptions): Promise<FileReadResult> {
    return this.inner.readFile(root, path, options)
  }
  readBytes(root: string, path: string, options?: FsReadOptions): Promise<FileBytesReadResult> {
    return this.inner.readBytes(root, path, options)
  }
  writeFile(root: string, path: string, content: string): Promise<FsWriteResult> {
    return this.inner.writeFile(root, path, content)
  }
  writeBytes(root: string, path: string, bytes: Uint8Array): Promise<FsWriteResult> {
    return this.inner.writeBytes(root, path, bytes)
  }
  stat(root: string, path: string): Promise<FileStat | null> {
    return this.inner.stat(root, path)
  }
  normalize(root: string, path: string): Promise<string> {
    return this.inner.normalize(root, path)
  }
  rename(root: string, from: string, to: string): Promise<void> {
    return this.inner.rename(root, from, to)
  }
  link(root: string, from: string, to: string): Promise<void> {
    return this.inner.link(root, from, to)
  }
  remove(root: string, path: string): Promise<void> {
    return this.inner.remove(root, path)
  }
}

describe('qrsync save_commit publish race (E19)', () => {
  it('two overlapping commits land as "invoice.pdf" and "invoice (1).pdf", both kept', async () => {
    const inner = new FakeFsPort()
    const definition = createQrsyncBuiltinDefinition({
      fs: new RendezvousFs(inner),
      store: new FakeStorePort(),
      clock: new FakeClock(1_700_000_000_000),
      resolveWorkspaceRoot: () => Promise.resolve(ROOT),
      uiHtml: UI_HTML,
      appVersion: APP_VERSION,
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await definition.attach(serverTransport)
    const client = new Client({ name: 'qrsync-commit-race', version: APP_VERSION })
    await client.connect(clientTransport)
    const first = await client.callTool({
      name: 'save_open',
      arguments: { fileName: 'invoice.pdf', size: 5, sha256: HELLO_SHA },
    })
    const second = await client.callTool({
      name: 'save_open',
      arguments: { fileName: 'invoice.pdf', size: 5, sha256: WORLD_SHA },
    })
    const idFirst = String(payloadOf(first)['saveId'])
    const idSecond = String(payloadOf(second)['saveId'])
    await client.callTool({ name: 'save_append', arguments: { saveId: idFirst, dataBase64: HELLO_B64 } })
    await client.callTool({ name: 'save_append', arguments: { saveId: idSecond, dataBase64: WORLD_B64 } })
    const [commitFirst, commitSecond] = await Promise.all([
      client.callTool({ name: 'save_commit', arguments: { saveId: idFirst, directory: '.' } }),
      client.callTool({ name: 'save_commit', arguments: { saveId: idSecond, directory: '.' } }),
    ])
    expect(commitFirst.isError).toBeUndefined()
    expect(commitSecond.isError).toBeUndefined()
    const names = [String(payloadOf(commitFirst)['fileName']), String(payloadOf(commitSecond)['fileName'])].sort()
    expect(names).toEqual(['invoice (1).pdf', 'invoice.pdf'])
    const contents = await Promise.all(
      ['invoice.pdf', 'invoice (1).pdf'].map(async (name) => {
        const read = await inner.readBytes(ROOT, name)
        return new TextDecoder().decode(read.bytes)
      }),
    )
    expect([...contents].sort()).toEqual(['hello', 'world'])
    const history = await client.callTool({ name: 'history_list', arguments: {} })
    expect(payloadOf(history)['total']).toBe(2)
    await client.close()
  })
})
