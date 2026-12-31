import { describe, expect, it } from 'vitest'

import { sha256Hex, utf8Encode, parseFrame, fileNameOf } from '@infinia/v2-qrsync-protocol'

import { BUILTIN_SESSION_META_KEY } from '../builtin.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { FakeClock, FakeFsPort, FakeStorePort } from '@infinia/v2-protocol'

import {
  APP_MIME,
  APP_VERSION,
  connectHarness,
  detailsPathOf,
  errorOf,
  payloadOf,
  QRSYNC_URI,
  rawListTools,
  recordOf,
  ROOT,
  TTL_ADVANCE,
  UI_HTML,
  type QrsyncHarness,
} from './qrsync-fixtures.js'
import { qrsyncReachesOutside } from './qrsync-handlers.js'
import { createQrsyncBuiltinDefinition } from './qrsync-server.js'

/**
 * The built-in `qrsync` MCP server (specs/qrsync 接口, examples E8–E14, E17,
 * R5/R6/R7) driven through the SDK `Client` over in-memory pairs, the pattern
 * the excel hosting tests use, with the protocol fakes as ports.
 */

const HELLO_SHA = sha256Hex(utf8Encode('hello'))
const HELLO_B64 = 'aGVsbG8='

async function openSave(harness: QrsyncHarness, fileName: string, size: number, sha256?: string): Promise<string> {
  const result = await harness.client.callTool({
    name: 'save_open',
    arguments: { fileName, size, ...(sha256 === undefined ? {} : { sha256 }) },
  })
  expect(result.isError).toBeUndefined()
  const payload = payloadOf(result)
  return String(payload['saveId'])
}

/** An append whose `isError` answer is collapsed to a plain boolean. */
async function appendSave(harness: QrsyncHarness, saveId: string, dataBase64: string): Promise<boolean> {
  const result = await harness.client.callTool({ name: 'save_append', arguments: { saveId, dataBase64 } })
  return result.isError === true
}

async function prepareText(harness: QrsyncHarness, text: string, fileName?: string): Promise<Record<string, unknown>> {
  const result = await harness.client.callTool({
    name: 'prepare',
    arguments: { text, ...(fileName === undefined ? {} : { fileName }) },
  })
  expect(result.isError).toBeUndefined()
  return payloadOf(result)
}

describe('qrsync built-in server: tools and App resource (E17)', () => {
  it('lists the nine tools with App bindings, visibility and annotations', async () => {
    const harness = await connectHarness()
    const tools = await rawListTools(harness.client)
    expect(tools.map((tool) => tool['name'])).toEqual([
      'prepare',
      'frames',
      'end',
      'save_open',
      'save_append',
      'save_commit',
      'save_abort',
      'history_list',
      'history_delete',
    ])
    const appOnly = new Set(['frames', 'end', 'save_open', 'save_append', 'save_commit', 'save_abort'])
    for (const tool of tools) {
      const meta = (tool['_meta'] ?? {}) as Record<string, unknown>
      const ui = recordOf(meta['ui'])
      expect(ui['resourceUri']).toBe(QRSYNC_URI)
      expect(meta['ui/resourceUri']).toBe(QRSYNC_URI)
      if (appOnly.has(String(tool['name']))) {
        expect(ui['visibility']).toEqual(['app'])
      } else {
        expect(ui['visibility']).toBeUndefined()
      }
    }
    const byName = new Map(tools.map((tool) => [String(tool['name']), tool]))
    expect(recordOf(byName.get('prepare')?.['annotations'])).toEqual({ readOnlyHint: true })
    expect(recordOf(byName.get('save_commit')?.['annotations'])).toEqual({})
    expect(recordOf(byName.get('history_delete')?.['annotations'])).toEqual({ destructiveHint: true })
    await harness.close()
  })

  it('serves the App HTML as the single ui://qrsync/app resource', async () => {
    const harness = await connectHarness()
    const listed = await harness.client.listResources()
    expect(listed.resources).toEqual([{ uri: QRSYNC_URI, name: 'Offline Transfer', mimeType: APP_MIME }])
    const read = await harness.client.readResource({ uri: QRSYNC_URI })
    const content = recordOf(read.contents[0])
    expect(content['mimeType']).toBe(APP_MIME)
    expect(content['text']).toBe(UI_HTML)
    await expect(harness.client.readResource({ uri: 'ui://other/panel' })).rejects.toMatchObject({ code: -32002 })
    await harness.close()
  })
})

describe('qrsync built-in server: prepare / frames / end (R1–R6, E8–E11)', () => {
  it('E1/E8: prepares text, answers the shape, and renders M/D frames on demand', async () => {
    const harness = await connectHarness()
    const payload = await prepareText(harness, 'hello, air-gapped world', 'note.txt')
    expect(payload['fileName']).toBe('note.txt')
    expect(payload['rawSize']).toBe(utf8Encode('hello, air-gapped world').length)
    expect(payload['totalChunks']).toBe(1)
    expect(payload['sha256']).toBe(sha256Hex(utf8Encode('hello, air-gapped world')))
    expect(String(payload['transferId'])).toMatch(/^qs-[0-9a-f]{12}$/)

    const frames = await harness.client.callTool({
      name: 'frames',
      arguments: { transferId: payload['transferId'], from: 0, count: 2 },
    })
    const framePayload = payloadOf(frames)
    expect(framePayload['totalChunks']).toBe(1)
    const list = framePayload['frames'] as string[]
    const meta = parseFrame(list[0] ?? '')
    expect(meta?.type).toBe('meta')
    if (meta?.type === 'meta') {
      expect(fileNameOf(meta)).toBe('note.txt')
      expect(meta.sha256).toBe(payload['sha256'])
    }
    expect(parseFrame(list[1] ?? '')?.type).toBe('data')
    await harness.close()
  })

  it('E8: prepares a project-relative file from the workspace and an absolute one from anywhere', async () => {
    const harness = await connectHarness()
    const bytes = new Uint8Array(900).map((_, index) => index % 251)
    await harness.fs.writeBytes(ROOT, 'blob.bin', bytes)
    const relative = await harness.client.callTool({ name: 'prepare', arguments: { path: 'blob.bin' } })
    expect(relative.isError).toBeUndefined()
    expect(payloadOf(relative)['rawSize']).toBe(900)

    // An absolute path is addressed through the SAME port under the root of
    // its own filesystem: root '/' + the path beneath it.
    await harness.fs.writeBytes('/', 'elsewhere/big.bin', bytes)
    const absolute = await harness.client.callTool({ name: 'prepare', arguments: { path: '/elsewhere/big.bin' } })
    expect(absolute.isError).toBeUndefined()
    expect(payloadOf(absolute)['rawSize']).toBe(900)
    await harness.close()
  })

  it('R32a: a relative path resolves the workspace of the calling session', async () => {
    const fs = new FakeFsPort()
    const store = new FakeStorePort()
    const clock = new FakeClock(1_700_000_000_000)
    const definition = createQrsyncBuiltinDefinition({
      fs,
      store,
      clock,
      resolveWorkspaceRoot: async (sessionId) => (sessionId === 's_a' ? 'proj-a' : sessionId === 's_b' ? 'proj-b' : ''),
      uiHtml: UI_HTML,
      appVersion: APP_VERSION,
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await definition.attach(serverTransport)
    const client = new Client({ name: 'qrsync-roots-test', version: APP_VERSION })
    await client.connect(clientTransport)
    const bytes = new Uint8Array(10).fill(9)
    await fs.writeBytes('proj-a', 'only-a.bin', bytes)
    const a = await client.callTool({
      name: 'prepare',
      arguments: { path: 'only-a.bin' },
      _meta: { [BUILTIN_SESSION_META_KEY]: 's_a' },
    })
    expect(a.isError).toBeUndefined()
    expect(payloadOf(a)['rawSize']).toBe(10)
    const b = await client.callTool({
      name: 'prepare',
      arguments: { path: 'only-a.bin' },
      _meta: { [BUILTIN_SESSION_META_KEY]: 's_b' },
    })
    expect(errorOf(b).code).toBe('FILE_NOT_FOUND')
    const sessionless = await client.callTool({ name: 'prepare', arguments: { path: 'only-a.bin' } })
    expect(errorOf(sessionless).code).toBe('WORKSPACE_UNAVAILABLE')
    await client.close()
  })

  it('R2: answers PAYLOAD_TOO_LARGE over the 64 MiB cap and FILE_NOT_FOUND for missing paths', async () => {
    const harness = await connectHarness()
    const missing = await harness.client.callTool({ name: 'prepare', arguments: { path: 'nope.bin' } })
    expect(errorOf(missing).code).toBe('FILE_NOT_FOUND')
    const overCap = await harness.client.callTool({
      name: 'prepare',
      arguments: { text: 'x'.repeat(64 * 1024 * 1024 + 1) },
    })
    expect(errorOf(overCap).code).toBe('PAYLOAD_TOO_LARGE')
    await harness.close()
  }, 20_000)

  it('E9: rejects double and missing sources with details.path', async () => {
    const harness = await connectHarness()
    const both = await harness.client.callTool({ name: 'prepare', arguments: { path: 'a', text: 'b' } })
    expect(both.isError).toBe(true)
    expect(errorOf(both).code).toBe('INVALID_ARGUMENTS')
    expect(detailsPathOf(both)).toBe('path')
    const neither = await harness.client.callTool({ name: 'prepare', arguments: {} })
    expect(errorOf(neither).code).toBe('INVALID_ARGUMENTS')
    expect(detailsPathOf(neither)).toBe('source')
    const unknownKey = await harness.client.callTool({ name: 'prepare', arguments: { data: 'x' } })
    expect(errorOf(unknownKey).code).toBe('INVALID_ARGUMENTS')
    await harness.close()
  })

  it('E10: clamps count to 500 and rejects negative from / unknown transferIds', async () => {
    const harness = await connectHarness()
    const payload = await prepareText(harness, 'x'.repeat(4000), 'x.txt')
    const transferId = String(payload['transferId'])
    const clamped = await harness.client.callTool({
      name: 'frames',
      arguments: { transferId, from: 0, count: 1000 },
    })
    expect((payloadOf(clamped)['frames'] as string[]).length).toBe(500)
    const negative = await harness.client.callTool({
      name: 'frames',
      arguments: { transferId, from: -1, count: 5 },
    })
    expect(errorOf(negative).code).toBe('INVALID_ARGUMENTS')
    const unknown = await harness.client.callTool({
      name: 'frames',
      arguments: { transferId: 'qs-000000000000', from: 0, count: 1 },
    })
    expect(errorOf(unknown).code).toBe('SESSION_NOT_FOUND')
    await harness.close()
  })

  it('E11: end {played: true} records a SEND row; plain end does not', async () => {
    const harness = await connectHarness()
    const first = await prepareText(harness, 'recorded payload', 'a.txt')
    const recorded = await harness.client.callTool({
      name: 'end',
      arguments: { transferId: first['transferId'], played: true },
    })
    expect(payloadOf(recorded)).toEqual({ ended: true, recorded: true })
    const second = await prepareText(harness, 'silent payload', 'b.txt')
    const silent = await harness.client.callTool({ name: 'end', arguments: { transferId: second['transferId'] } })
    expect(payloadOf(silent)).toEqual({ ended: true, recorded: false })
    const history = await harness.client.callTool({ name: 'history_list', arguments: {} })
    const items = payloadOf(history)['items'] as Record<string, unknown>[]
    expect(items.length).toBe(1)
    expect(items[0]).toMatchObject({ direction: 'send', fileName: 'a.txt' })
    const unknown = await harness.client.callTool({ name: 'end', arguments: { transferId: 'qs-000000000000' } })
    expect(errorOf(unknown).code).toBe('SESSION_NOT_FOUND')
    await harness.close()
  })

  it('R5: the session TTL expires after 30 idle minutes; access refreshes it', async () => {
    const harness = await connectHarness()
    const payload = await prepareText(harness, 'ttl payload', 't.txt')
    const transferId = String(payload['transferId'])
    harness.clock.advance(TTL_ADVANCE)
    const expired = await harness.client.callTool({ name: 'frames', arguments: { transferId, from: 0, count: 1 } })
    expect(errorOf(expired).code).toBe('SESSION_NOT_FOUND')
    await harness.close()
  })

  it('R5: an access within the TTL keeps the session alive', async () => {
    const harness = await connectHarness()
    const payload = await prepareText(harness, 'refresh payload', 'r.txt')
    const transferId = String(payload['transferId'])
    harness.clock.advance(20 * 60 * 1000)
    const touch = await harness.client.callTool({ name: 'frames', arguments: { transferId, from: 0, count: 1 } })
    expect(touch.isError).toBeUndefined()
    harness.clock.advance(20 * 60 * 1000)
    const alive = await harness.client.callTool({ name: 'frames', arguments: { transferId, from: 0, count: 1 } })
    expect(alive.isError).toBeUndefined()
    await harness.close()
  })

  it('capacity 3: a fourth prepare silently evicts the least-recently-used session', async () => {
    const harness = await connectHarness()
    const ids: string[] = []
    for (let i = 0; i < 4; i += 1) {
      const payload = await prepareText(harness, `payload ${i}`, `p${i}.txt`)
      ids.push(String(payload['transferId']))
    }
    const evicted = await harness.client.callTool({ name: 'frames', arguments: { transferId: ids[0], from: 0, count: 1 } })
    expect(errorOf(evicted).code).toBe('SESSION_NOT_FOUND')
    const freshest = await harness.client.callTool({ name: 'frames', arguments: { transferId: ids[3]!, from: 0, count: 1 } })
    expect(freshest.isError).toBeUndefined()
    await harness.close()
  })
})

describe('qrsync built-in server: the save three-step (R7, E12–E14)', () => {
  it('E12: open/append/commit writes the file into the workspace directory', async () => {
    const harness = await connectHarness()
    const saveId = await openSave(harness, 'greeting.txt', 5, HELLO_SHA)
    const appended = await harness.client.callTool({ name: 'save_append', arguments: { saveId, dataBase64: HELLO_B64 } })
    expect(payloadOf(appended)['received']).toBe(5)
    const committed = await harness.client.callTool({
      name: 'save_commit',
      arguments: { saveId, directory: 'out' },
      _meta: { [BUILTIN_SESSION_META_KEY]: 'session-1' },
    })
    expect(committed.isError).toBeUndefined()
    expect(payloadOf(committed)).toEqual({ path: 'out/greeting.txt', bytes: 5, fileName: 'greeting.txt' })
    const written = await harness.fs.readBytes(ROOT, 'out/greeting.txt')
    expect(new TextDecoder().decode(written.bytes)).toBe('hello')
    await harness.close()
  })

  it('E12: a same-named file lands as "<stem> (1)<ext>" and never overwrites', async () => {
    const harness = await connectHarness()
    await harness.fs.writeBytes(ROOT, 'keep.txt', utf8Encode('original'))
    const saveId = await openSave(harness, 'keep.txt', 5, HELLO_SHA)
    await appendSave(harness, saveId, HELLO_B64)
    const committed = await harness.client.callTool({ name: 'save_commit', arguments: { saveId, directory: '.' } })
    expect(payloadOf(committed)).toMatchObject({ path: 'keep (1).txt' })
    const original = await harness.fs.readBytes(ROOT, 'keep.txt')
    expect(new TextDecoder().decode(original.bytes)).toBe('original')
    const renamed = await harness.fs.readBytes(ROOT, 'keep (1).txt')
    expect(new TextDecoder().decode(renamed.bytes)).toBe('hello')
    await harness.close()
  })

  // The E19 overlapping-commits race lives in qrsync-save-commit.test.ts.

  it('E13: a declared digest mismatch writes nothing and keeps the session', async () => {
    const harness = await connectHarness()
    const saveId = await openSave(harness, 'verified.bin', 5, HELLO_SHA)
    await appendSave(harness, saveId, 'bWl4ZWQ=') // "mixed"
    const mismatch = await harness.client.callTool({ name: 'save_commit', arguments: { saveId, directory: 'out' } })
    expect(mismatch.isError).toBe(true)
    expect(errorOf(mismatch).code).toBe('SHA256_MISMATCH')
    const listing = await harness.fs.listDir(ROOT, 'out').catch(() => [])
    expect(listing.length).toBe(0)
    // The session survives, unchanged: a further append would still bust the
    // declared size, so the correction path is abort + reopen + commit.
    const still = await appendSave(harness, saveId, HELLO_B64)
    expect(still).toBe(true) // SIZE_EXCEEDED: the wrong bytes are still there
    const aborted = await harness.client.callTool({ name: 'save_abort', arguments: { saveId } })
    expect(aborted.isError).toBeUndefined()
    const retryId = await openSave(harness, 'verified.bin', 5, HELLO_SHA)
    await appendSave(harness, retryId, HELLO_B64)
    const committed = await harness.client.callTool({
      name: 'save_commit',
      arguments: { saveId: retryId, directory: 'out' },
    })
    expect(committed.isError).toBeUndefined()
    expect(payloadOf(committed)).toEqual({ path: 'out/verified.bin', bytes: 5, fileName: 'verified.bin' })
    await harness.close()
  })

  it('E14: an append over the declared size is refused and the session stays unchanged', async () => {
    const harness = await connectHarness()
    const saveId = await openSave(harness, 'tight.bin', 4)
    const over = await harness.client.callTool({ name: 'save_append', arguments: { saveId, dataBase64: 'aGVsbG8=' } })
    expect(over.isError).toBe(true)
    expect(errorOf(over).code).toBe('SIZE_EXCEEDED')
    const unchanged = await appendSave(harness, saveId, 'aGVsbG8=') // still 5 > 4
    expect(unchanged).toBe(true)
    const fitting = await harness.client.callTool({ name: 'save_append', arguments: { saveId, dataBase64: 'dGVzdA==' } })
    expect(payloadOf(fitting)['received']).toBe(4)
    await harness.close()
  })

  it('rejects malformed base64, over-cap chunks, unknown ids and full stores', async () => {
    const harness = await connectHarness()
    const badBase64 = await harness.client.callTool({
      name: 'save_append',
      arguments: { saveId: 'sv-000000000000', dataBase64: '!!!!' },
    })
    expect(badBase64.isError).toBe(true)
    const saveId = await openSave(harness, 'a.bin', 600)
    const sloppy = await appendSave(harness, saveId, 'aGVsbG8') // length % 4 ≠ 0
    expect(sloppy).toBe(true)
    const padded = await appendSave(harness, saveId, 'aGVsbG8=') // decoded 5 bytes, within the 600 declared
    expect(padded).toBe(false)
    const aborted = await harness.client.callTool({ name: 'save_abort', arguments: { saveId } })
    expect(payloadOf(aborted)).toEqual({ aborted: true })
    const afterAbort = await harness.client.callTool({ name: 'save_append', arguments: { saveId, dataBase64: HELLO_B64 } })
    expect(errorOf(afterAbort).code).toBe('SESSION_NOT_FOUND')
    // Capacity 4: fill the store, then a fifth open is SAVE_CAPACITY.
    const ids: string[] = []
    for (let i = 0; i < 4; i += 1) ids.push(await openSave(harness, `c${i}.bin`, 10))
    expect(ids.length).toBe(4)
    const full = await harness.client.callTool({ name: 'save_open', arguments: { fileName: 'c5.bin', size: 10 } })
    expect(errorOf(full).code).toBe('SAVE_CAPACITY')
    // TTL frees slots.
    harness.clock.advance(TTL_ADVANCE)
    const freed = await harness.client.callTool({ name: 'save_open', arguments: { fileName: 'c6.bin', size: 10 } })
    expect(freed.isError).toBeUndefined()
    await harness.close()
  })

  it('rejects a decoded chunk over 512 KiB (SIZE_EXCEEDED)', async () => {
    const harness = await connectHarness()
    const saveId = await openSave(harness, 'big.bin', 1024 * 1024)
    const bigChunk = Buffer.from(new Uint8Array(512 * 1024 + 1).fill(7)).toString('base64')
    const over = await harness.client.callTool({ name: 'save_append', arguments: { saveId, dataBase64: bigChunk } })
    expect(errorOf(over).code).toBe('SIZE_EXCEEDED')
    await harness.close()
  })

  it('commit resolves an empty directory to the call workspace and absolute ones outside it', async () => {
    const harness = await connectHarness()
    const saveId = await openSave(harness, 'rooted.txt', 5, HELLO_SHA)
    await appendSave(harness, saveId, HELLO_B64)
    const committed = await harness.client.callTool({
      name: 'save_commit',
      arguments: { saveId, directory: '' },
      _meta: { [BUILTIN_SESSION_META_KEY]: 'session-1' },
    })
    expect(payloadOf(committed)['path']).toBe('rooted.txt')
    const written = await harness.fs.readBytes(ROOT, 'rooted.txt')
    expect(new TextDecoder().decode(written.bytes)).toBe('hello')

    const outside = await openSave(harness, 'elsewhere.txt', 5, HELLO_SHA)
    await appendSave(harness, outside, HELLO_B64)
    const absolute = await harness.client.callTool({
      name: 'save_commit',
      arguments: { saveId: outside, directory: '/elsewhere' },
    })
    expect(payloadOf(absolute)['path']).toBe('/elsewhere/elsewhere.txt')
    const outWritten = await harness.fs.readBytes('/', 'elsewhere/elsewhere.txt')
    expect(new TextDecoder().decode(outWritten.bytes)).toBe('hello')
    await harness.close()
  })

  it('answers WORKSPACE_UNAVAILABLE for a relative directory with no workspace', async () => {
    const harness = await connectHarness(async () => '')
    const saveId = await openSave(harness, 'nowhere.txt', 5)
    await appendSave(harness, saveId, HELLO_B64)
    const committed = await harness.client.callTool({ name: 'save_commit', arguments: { saveId, directory: 'out' } })
    expect(committed.isError).toBe(true)
    expect(errorOf(committed).code).toBe('WORKSPACE_UNAVAILABLE')
    await harness.close()
  })

  it('records RECEIVE history with source and durationMs and sanitises hostile names', async () => {
    const harness = await connectHarness()
    const saveId = await openSave(harness, 'bad/name\\with|pipes.jpg', 5, HELLO_SHA)
    await appendSave(harness, saveId, HELLO_B64)
    const committed = await harness.client.callTool({
      name: 'save_commit',
      arguments: { saveId, directory: 'out', source: 'screen', durationMs: 4200 },
    })
    expect(committed.isError).toBeUndefined()
    const writtenName = String(payloadOf(committed)['fileName'])
    expect(writtenName).toBe('badnamewith|pipes.jpg')
    const history = await harness.client.callTool({ name: 'history_list', arguments: {} })
    const items = payloadOf(history)['items'] as Record<string, unknown>[]
    const first = items[0] ?? {}
    expect(first).toMatchObject({ direction: 'receive', source: 'screen', durationMs: 4200 })
    expect(first['fileName']).toBe(writtenName)
    await harness.close()
  })
})

describe('qrsync built-in server: history (R10)', () => {
  it('lists newest first with clamped limit and offset; deletes by id', async () => {
    const harness = await connectHarness()
    for (let i = 0; i < 3; i += 1) {
      const payload = await prepareText(harness, `history ${i}`, `h${i}.txt`)
      await harness.client.callTool({ name: 'end', arguments: { transferId: payload['transferId'], played: true } })
    }
    const all = await harness.client.callTool({ name: 'history_list', arguments: {} })
    expect(payloadOf(all)['total']).toBe(3)
    const items = payloadOf(all)['items'] as Record<string, unknown>[]
    expect(items.map((item) => item['fileName'])).toEqual(['h2.txt', 'h1.txt', 'h0.txt'])

    const paged = await harness.client.callTool({ name: 'history_list', arguments: { limit: 1, offset: 1 } })
    const pagedItems = payloadOf(paged)['items'] as Record<string, unknown>[]
    expect(pagedItems.map((item) => item['fileName'])).toEqual(['h1.txt'])

    const clamped = await harness.client.callTool({ name: 'history_list', arguments: { limit: 1000 } })
    expect((payloadOf(clamped)['items'] as unknown[]).length).toBe(3)

    const id = String(items[0]?.['id'])
    const deleted = await harness.client.callTool({ name: 'history_delete', arguments: { id } })
    expect(payloadOf(deleted)).toEqual({ deleted: true })
    const missing = await harness.client.callTool({ name: 'history_delete', arguments: { id: 'h-nope' } })
    expect(errorOf(missing).code).toBe('HISTORY_NOT_FOUND')
    await harness.close()
  })
})

describe('qrsyncReachesOutside (S-07 R11 修订)', () => {
  it('is true exactly when a path or directory argument is absolute', () => {
    expect(qrsyncReachesOutside('prepare', { path: '/tmp/a.bin' })).toBe(true)
    expect(qrsyncReachesOutside('prepare', { path: 'a.bin' })).toBe(false)
    expect(qrsyncReachesOutside('prepare', { text: 'x' })).toBe(false)
    expect(qrsyncReachesOutside('save_commit', { saveId: 's', directory: '/tmp' })).toBe(true)
    expect(qrsyncReachesOutside('save_commit', { saveId: 's', directory: 'out' })).toBe(false)
    expect(qrsyncReachesOutside('frames', { transferId: 't', from: 0, count: 1 })).toBe(false)
    expect(qrsyncReachesOutside('prepare', undefined)).toBe(false)
  })
})
