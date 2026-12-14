/// <reference types="node" />

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ARTIFACT_WRITE_FAILED } from '@infinia/v2-protocol'

import { createNodeArtifactPort } from './artifact-store.js'

/**
 * Filesystem artifact store tests (specs/tools/SPEC.md R22〔2026-12-04 补〕,
 * card 大结果落盘): the `<sessionId>/<toolCallId>-<name>` layout, name
 * sanitization, the atomic temp+rename write (no temp residue), string and
 * byte payloads, `load` round trips and refusals. Each test runs in a temp
 * directory removed afterwards.
 */

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'infinia-artifacts-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('createNodeArtifactPort', () => {
  it('saves text under artifacts/<sessionId>/<toolCallId>-<name> and reports size', async () => {
    const store = createNodeArtifactPort(root)
    const saved = await store.save({ sessionId: 's_1', turnId: 't_1', toolCallId: 'call_1', name: 'run-command', bytes: 'x'.repeat(1234) })
    expect(saved.sizeBytes).toBe(1234)
    expect(saved.path).toBe('artifacts/s_1/call_1-run-command')
    expect(saved.id).toBe(saved.path)
    const file = path.join(root, 'artifacts', 's_1', 'call_1-run-command')
    expect(readFileSync(file, 'utf8')).toBe('x'.repeat(1234))
  })

  it('leaves no temp files behind (atomic write via temp + rename)', async () => {
    const store = createNodeArtifactPort(root)
    await store.save({ sessionId: 's_1', turnId: 't_1', toolCallId: 'call_1', name: 'out', bytes: 'data' })
    const sessionDir = path.join(root, 'artifacts', 's_1')
    expect(readdirSync(sessionDir)).toEqual(['call_1-out'])
    expect(existsSync(path.join(sessionDir, 'call_1-out.tmp'))).toBe(false)
  })

  it('sanitizes the name fragment and caps it at 80 characters', async () => {
    const store = createNodeArtifactPort(root)
    const saved = await store.save({
      sessionId: 's_1',
      turnId: 't_1',
      toolCallId: 'call_1',
      name: `../../etc/${'a'.repeat(120)}`,
      bytes: 'x',
    })
    const fileName = saved.path.split('/')[2] ?? ''
    expect(fileName.startsWith('call_1-')).toBe(true)
    expect(fileName).toMatch(/^[A-Za-z0-9._-]+$/)
    // 80 sanitised name chars + the `call_1-` prefix.
    expect(fileName.length).toBeLessThanOrEqual('call_1-'.length + 80)
    expect(existsSync(path.join(root, 'artifacts', 's_1', fileName))).toBe(true)
  })

  it('persists Uint8Array payloads byte-exactly', async () => {
    const store = createNodeArtifactPort(root)
    const bytes = new Uint8Array([0, 1, 2, 255])
    const saved = await store.save({ sessionId: 's_1', turnId: 't_1', toolCallId: 'call_2', name: 'blob', bytes })
    expect(saved.sizeBytes).toBe(4)
    const loaded = await store.load?.(saved.id)
    expect(Array.from(loaded ?? [])).toEqual([0, 1, 2, 255])
  })

  it('creates session directories on demand and separates sessions', async () => {
    const store = createNodeArtifactPort(root)
    await store.save({ sessionId: 's_1', turnId: 't_1', toolCallId: 'call_1', name: 'a', bytes: 'one' })
    await store.save({ sessionId: 's_2', turnId: 't_1', toolCallId: 'call_1', name: 'a', bytes: 'two' })
    expect(readFileSync(path.join(root, 'artifacts', 's_1', 'call_1-a'), 'utf8')).toBe('one')
    expect(readFileSync(path.join(root, 'artifacts', 's_2', 'call_1-a'), 'utf8')).toBe('two')
  })

  it('answers null for unknown ids on load and rejects traversal ids', async () => {
    const store = createNodeArtifactPort(root)
    await expect(store.load?.('artifacts/s_1/missing')).resolves.toBeNull()
    await expect(store.load?.('../escape')).rejects.toMatchObject({ code: ARTIFACT_WRITE_FAILED })
  })

  it('refuses unsafe session ids with ARTIFACT_WRITE_FAILED', async () => {
    const store = createNodeArtifactPort(root)
    for (const sessionId of ['../escape', '', '.hidden', 'a/b']) {
      await expect(
        store.save({ sessionId, turnId: 't_1', toolCallId: 'call_1', name: 'x', bytes: 'x' }),
      ).rejects.toMatchObject({ code: ARTIFACT_WRITE_FAILED })
    }
  })
})
