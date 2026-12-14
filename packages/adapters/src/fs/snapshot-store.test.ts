/// <reference types="node" />

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createFsSnapshotStore } from './snapshot-store.js'

/**
 * Filesystem snapshot store tests (S-15 R32–R35, card 工作区快照): the
 * `<sessionId>/<callId>/<relativePath>` layout with its manifest, the
 * earliest-baseline rule for `load`/`list`, whole-session and path-scoped
 * `clear`, and the refusal of unsafe ids/paths. Each test runs in a temp
 * directory removed afterwards.
 */

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'infinia-snapshots-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const encoder = new TextEncoder()

function bytesOf(text: string): Uint8Array {
  return encoder.encode(text)
}

describe('createFsSnapshotStore', () => {
  it('saves copies under <sessionId>/<callId>/<path> and lists them in save order', async () => {
    const store = createFsSnapshotStore(root)
    await store.save('s_1', 'call_1', 'src/a.ts', bytesOf('one'))
    // A second save for the same path is a no-op: the earliest copy is the
    // baseline (the store keeps it, the later call is not even recorded).
    await store.save('s_1', 'call_2', 'src/a.ts', bytesOf('two'))
    await store.save('s_1', 'call_2', 'src/b.ts', bytesOf('bee'))

    const copy = readFileSync(path.join(root, 's_1', 'call_1', 'src', 'a.ts'))
    expect(copy.toString('utf8')).toBe('one')

    const records = await store.list('s_1')
    expect(records.map((record) => [record.callId, record.path])).toEqual([
      ['call_1', 'src/a.ts'],
      ['call_2', 'src/b.ts'],
    ])
    expect(records[0]?.sizeBytes).toBe(3)
    expect(records[0]?.savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('loads the earliest copy of a path and answers null without one', async () => {
    const store = createFsSnapshotStore(root)
    await store.save('s_1', 'call_1', 'a.txt', bytesOf('earliest'))
    // The later save for the same path is skipped by the store itself.
    await store.save('s_1', 'call_2', 'a.txt', bytesOf('later'))

    const loaded = await store.load('s_1', 'a.txt')
    expect(loaded === null ? '' : new TextDecoder().decode(loaded)).toBe('earliest')
    await expect(store.load('s_1', 'missing.txt')).resolves.toBeNull()
    await expect(store.load('s_other', 'a.txt')).resolves.toBeNull()
  })

  it('keeps the earliest baseline when a later save arrives for the same path', async () => {
    const store = createFsSnapshotStore(root)
    await store.save('s_1', 'call_1', 'a.txt', bytesOf('earliest'))
    await store.save('s_1', 'call_2', 'a.txt', bytesOf('must not shadow'))
    const records = await store.list('s_1')
    expect(records).toHaveLength(1)
    expect(records[0]?.callId).toBe('call_1')
  })

  it('clears a whole session, or only one path, keeping the rest revertible', async () => {
    const store = createFsSnapshotStore(root)
    await store.save('s_1', 'call_1', 'a.txt', bytesOf('a'))
    await store.save('s_1', 'call_1', 'b.txt', bytesOf('b'))
    await store.save('s_2', 'call_9', 'a.txt', bytesOf('other session'))

    await store.clear('s_1', 'a.txt')
    await expect(store.load('s_1', 'a.txt')).resolves.toBeNull()
    const kept = await store.load('s_1', 'b.txt')
    expect(kept === null ? '' : new TextDecoder().decode(kept)).toBe('b')
    expect(existsSync(path.join(root, 's_1', 'call_1', 'a.txt'))).toBe(false)

    await store.clear('s_1')
    expect(existsSync(path.join(root, 's_1'))).toBe(false)
    await expect(store.list('s_1')).resolves.toEqual([])
    // Other sessions keep their baselines.
    await expect(store.load('s_2', 'a.txt')).resolves.not.toBeNull()
  })

  it('skips manifest entries whose bytes vanished', async () => {
    const store = createFsSnapshotStore(root)
    await store.save('s_1', 'call_1', 'a.txt', bytesOf('a'))
    writeFileSync(path.join(root, 's_1', 'call_1', 'a.txt'), 'replaced by hand')
    await expect(store.list('s_1')).resolves.toHaveLength(1)
    rmSync(path.join(root, 's_1', 'call_1', 'a.txt'))
    await expect(store.list('s_1')).resolves.toEqual([])
  })

  it('rejects unsafe session ids, call ids and paths (never escapes the root)', async () => {
    const store = createFsSnapshotStore(root)
    await expect(store.save('../escape', 'call_1', 'a.txt', bytesOf('x'))).rejects.toMatchObject({
      code: 'PATH_INVALID',
    })
    await expect(store.save('s_1', '../call', 'a.txt', bytesOf('x'))).rejects.toMatchObject({
      code: 'PATH_INVALID',
    })
    for (const bad of ['../a.txt', '/abs.txt', 'a\\b.txt', 'a//b.txt', './a.txt', 'a/../b.txt']) {
      await expect(store.save('s_1', 'call_1', bad, bytesOf('x'))).rejects.toMatchObject({
        code: 'PATH_INVALID',
      })
      await expect(store.clear('s_1', bad)).rejects.toMatchObject({ code: 'PATH_INVALID' })
    }
    expect(existsSync(path.join(root, 'escape'))).toBe(false)
  })
})
