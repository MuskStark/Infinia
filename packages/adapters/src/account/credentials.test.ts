import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { CredentialBlob } from '@infinia/v2-protocol'

import { CREDENTIALS_FILE_NAME, CREDENTIALS_KEY_NAME, createFileCredentialStore } from './credentials.js'

/**
 * Credential file tests (card R10.9, specs/account S-24 R14): a saved blob
 * decrypts back identically, both files carry `0o600` mode bits, a replaced
 * key or corrupted file reads as `null` without throwing, and `clear`
 * removes both files. Every test uses a temp directory removed afterwards.
 */

const cleanups: (() => void)[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-credentials-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

const blob: CredentialBlob = {
  version: 1,
  cloudUrl: 'https://cloud.example',
  accessToken: `at_${'A'.repeat(43)}`,
  refreshToken: `rt_${'b'.repeat(43)}`,
  account: {
    id: 'acc_0123456789ab',
    email: 'me@example.com',
    displayName: 'Me',
    avatarUrl: null,
    emailVerified: true,
    isPublisher: false,
    createdAt: '2026-12-01T10:00:00.000Z',
  },
}

describe('file credential store', () => {
  it('round-trips a blob through the encrypted file', async () => {
    const dir = tempDir()
    const store = createFileCredentialStore(dir)
    await store.save(blob)
    expect(await store.load()).toEqual(blob)
  })

  it('writes both files with 0600 mode bits', async () => {
    const dir = tempDir()
    const store = createFileCredentialStore(dir)
    await store.save(blob)
    const fileMode = statSync(path.join(dir, CREDENTIALS_FILE_NAME)).mode & 0o777
    const keyMode = statSync(path.join(dir, CREDENTIALS_KEY_NAME)).mode & 0o777
    expect(fileMode).toBe(0o600)
    expect(keyMode).toBe(0o600)
  })

  it('returns null before the first save and when either file is missing', async () => {
    const dir = tempDir()
    const store = createFileCredentialStore(dir)
    expect(await store.load()).toBeNull()
    await store.save(blob)
    rmSync(path.join(dir, CREDENTIALS_FILE_NAME))
    expect(await store.load()).toBeNull()
  })

  it('returns null after the key is replaced', async () => {
    const dir = tempDir()
    const store = createFileCredentialStore(dir)
    await store.save(blob)
    writeFileSync(path.join(dir, CREDENTIALS_KEY_NAME), randomBytes(32), { mode: 0o600 })
    expect(await store.load()).toBeNull()
  })

  it('returns null when the credentials file is corrupted', async () => {
    const dir = tempDir()
    const store = createFileCredentialStore(dir)
    await store.save(blob)
    writeFileSync(path.join(dir, CREDENTIALS_FILE_NAME), 'not the encrypted json', { mode: 0o600 })
    expect(await store.load()).toBeNull()
  })

  it('clear removes both files and tolerates being called again', async () => {
    const dir = tempDir()
    const store = createFileCredentialStore(dir)
    await store.save(blob)
    await store.clear()
    expect(existsSync(path.join(dir, CREDENTIALS_FILE_NAME))).toBe(false)
    expect(existsSync(path.join(dir, CREDENTIALS_KEY_NAME))).toBe(false)
    expect(await store.load()).toBeNull()
    await expect(store.clear()).resolves.toBeUndefined()
  })

  it('creates the directory tree when it does not exist yet', async () => {
    const root = tempDir()
    const dir = path.join(root, 'account', 'nested')
    const store = createFileCredentialStore(dir)
    await store.save(blob)
    expect(await store.load()).toEqual(blob)
  })
})
