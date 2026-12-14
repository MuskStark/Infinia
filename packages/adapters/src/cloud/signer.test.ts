/// <reference types="node" />

import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { LogFieldValue, Logger } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'
import { loadOrCreateEd25519Signer } from './signer.js'

/**
 * Ed25519 store signing key (specs/store R17, card R10.8): create on first
 * start (0600, public key logged), reuse the same key afterwards, and refuse
 * a corrupted key file instead of silently rotating the trust root.
 * Everything runs in a temp directory.
 */

interface RecordedEntry {
  level: LogFieldValue
  message: string
  fields: Record<string, LogFieldValue>
}

/** A `Logger` fake that records every call, `child()` merging fields. */
function recordingLogger(): { logger: Logger; entries: RecordedEntry[] } {
  const entries: RecordedEntry[] = []
  const make = (merged: Record<string, LogFieldValue>): Logger => ({
    debug: (message, extra) => entries.push({ level: 'debug', message, fields: { ...merged, ...extra } }),
    info: (message, extra) => entries.push({ level: 'info', message, fields: { ...merged, ...extra } }),
    warn: (message, extra) => entries.push({ level: 'warn', message, fields: { ...merged, ...extra } }),
    error: (message, extra) => entries.push({ level: 'error', message, fields: { ...merged, ...extra } }),
    child: (childFields) => make({ ...merged, ...childFields }),
  })
  return { logger: make({}), entries }
}

let root = ''

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  root = ''
})

/** A fresh data dir; the key file sits in a not-yet-existing nested dir. */
function keyFilePath(): string {
  root = mkdtempSync(path.join(tmpdir(), 'infinia-cloud-signer-'))
  return path.join(root, 'cloud', 'keys', 'store-ed25519.json')
}

describe('loadOrCreateEd25519Signer', () => {
  it('creates the key file (0600) when absent and logs the public key', async () => {
    const keyFile = keyFilePath()
    const { logger, entries } = recordingLogger()
    const signer = await loadOrCreateEd25519Signer(keyFile, logger)
    expect(signer.keyId).toMatch(/^k_[0-9a-f]{8}$/)
    expect(statSync(keyFile).mode & 0o777).toBe(0o600)
    const stored = JSON.parse(readFileSync(keyFile, 'utf8')) as Record<string, unknown>
    expect(stored['keyId']).toBe(signer.keyId)
    expect(Buffer.from(String(stored['privateKey']), 'base64')).toHaveLength(32)
    const publicKey = Buffer.from(String(stored['publicKey']), 'base64')
    expect(publicKey).toHaveLength(32)
    expect(typeof stored['createdAt']).toBe('string')
    // The creation log names the public key and the key file path.
    const logged = entries.find((entry) => entry.level === 'info')
    expect(logged?.fields['publicKey']).toBe(String(stored['publicKey']))
    expect(logged?.fields['keyFile']).toBe(keyFile)
  })

  it('loads the same key on the second call and signs deterministically', async () => {
    const keyFile = keyFilePath()
    const first = await loadOrCreateEd25519Signer(keyFile, recordingLogger().logger)
    const second = await loadOrCreateEd25519Signer(keyFile, recordingLogger().logger)
    expect(second.keyId).toBe(first.keyId)
    const bytes = new TextEncoder().encode('catalog payload')
    expect(await second.sign(bytes)).toBe(await first.sign(bytes))
    // The file was not rewritten with a different key.
    const stored = JSON.parse(readFileSync(keyFile, 'utf8')) as Record<string, unknown>
    expect(stored['keyId']).toBe(first.keyId)
  })

  it('signs so that the stored public key verifies the signature (R16 shape)', async () => {
    const { createPublicKey, verify: nodeVerify } = await import('node:crypto')
    const keyFile = keyFilePath()
    const signer = await loadOrCreateEd25519Signer(keyFile, recordingLogger().logger)
    const stored = JSON.parse(readFileSync(keyFile, 'utf8')) as Record<string, unknown>
    const raw = Buffer.from(String(stored['publicKey']), 'base64')
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw])
    const publicKey = createPublicKey({ key: spki, format: 'der', type: 'spki' })
    const payload = new TextEncoder().encode('{"seq":1}')
    const signature = Buffer.from(await signer.sign(payload), 'base64')
    expect(signature).toHaveLength(64)
    expect(nodeVerify(null, payload, publicKey, signature)).toBe(true)
  })

  it('rejects a corrupted key file with STORE_KEY_INVALID and never replaces it', async () => {
    const keyFile = keyFilePath()
    const valid = JSON.stringify({
      keyId: 'k_0123abcd',
      publicKey: Buffer.alloc(32, 7).toString('base64'),
      privateKey: Buffer.alloc(32, 9).toString('base64'),
      createdAt: '2026-12-12T00:00:00.000Z',
    })
    const corrupt: Array<[string, string]> = [
      ['not JSON', '{ this is not json'],
      [
        'missing field',
        JSON.stringify({
          keyId: 'k_0123abcd',
          publicKey: Buffer.alloc(32, 7).toString('base64'),
          createdAt: 'x',
        }),
      ],
      ['wrong length', JSON.stringify({ ...JSON.parse(valid), privateKey: Buffer.alloc(16).toString('base64') })],
      ['bad keyId', JSON.stringify({ ...JSON.parse(valid), keyId: 'root' })],
    ]
    for (const [label, content] of corrupt) {
      mkdirSync(path.dirname(keyFile), { recursive: true })
      writeFileSync(keyFile, content, { mode: 0o600 })
      await expect(loadOrCreateEd25519Signer(keyFile, recordingLogger().logger), label).rejects.toMatchObject({
        code: 'STORE_KEY_INVALID',
      })
      // The corrupted file is still there, untouched — no silent rotation.
      expect(readFileSync(keyFile, 'utf8')).toBe(content)
    }
  })
})
