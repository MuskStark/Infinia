import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { AdapterError } from '../errors.js'
import { createFileKeySecretBox } from './secret-box.js'

/**
 * The file-key secret box (specs/mail R2): one 32-byte random key in a
 * `0o600` file, AES-256-GCM sealing with the `v1:` wire format. Examples:
 * the seal/open round trip, the tamper rejection, the shared key and the key
 * file's permission bits.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-mail-secret-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('createFileKeySecretBox (specs/mail R2)', () => {
  it('seals and opens text round trip', async () => {
    const box = createFileKeySecretBox(join(root, 'round-trip', 'credential.key'))
    const sealed = await box.seal('hunter2 密码')
    expect(sealed.startsWith('v1:')).toBe(true)
    expect(sealed).not.toContain('hunter2')
    expect(await box.open(sealed)).toBe('hunter2 密码')
  })

  it('seals the same text differently each time (fresh nonce)', async () => {
    const box = createFileKeySecretBox(join(root, 'nonces', 'credential.key'))
    const a = await box.seal('same')
    const b = await box.seal('same')
    expect(a).not.toBe(b)
    expect(await box.open(a)).toBe('same')
    expect(await box.open(b)).toBe('same')
  })

  it('rejects a tampered or foreign sealed value with SECRET_LOCKED', async () => {
    const box = createFileKeySecretBox(join(root, 'tamper', 'credential.key'))
    const sealed = await box.seal('secret')
    const parts = sealed.split(':')
    const flipped = `${parts[0]}:${parts[1]}:${parts[2]!.slice(0, -2)}AB`
    await expect(box.open(flipped)).rejects.toMatchObject({ code: 'SECRET_LOCKED' })
    await expect(box.open('v1:not-base64!!:also-bad!!')).rejects.toMatchObject({ code: 'SECRET_LOCKED' })
    await expect(box.open('v2:aaaa:bbbb')).rejects.toMatchObject({ code: 'SECRET_LOCKED' })
    await expect(box.open('plaintext')).rejects.toMatchObject({ code: 'SECRET_LOCKED' })
    // The rejection is the adapter's coded error.
    await expect(box.open('plaintext')).rejects.toBeInstanceOf(AdapterError)
  })

  it('gives two boxes on one path the same key', async () => {
    const keyPath = join(root, 'shared', 'credential.key')
    const boxA = createFileKeySecretBox(keyPath)
    const sealed = await boxA.seal('shared secret')
    const boxB = createFileKeySecretBox(keyPath)
    expect(await boxB.open(sealed)).toBe('shared secret')
    expect(await boxA.open(await boxB.seal('other direction'))).toBe('other direction')
  })

  it('keeps an existing key file and stores it 0o600', async () => {
    const dir = join(root, 'existing')
    const keyPath = join(dir, 'credential.key')
    mkdirSync(dir, { recursive: true })
    const key = Buffer.alloc(32, 7)
    writeFileSync(keyPath, key, { mode: 0o600 })
    const box = createFileKeySecretBox(keyPath)
    const sealed = await box.seal('kept key')
    expect(readFileSync(keyPath)).toEqual(key)
    expect(await box.open(sealed)).toBe('kept key')
  })

  it('writes the key file with mode 0o600', async () => {
    const keyPath = join(root, 'mode', 'credential.key')
    const box = createFileKeySecretBox(keyPath)
    await box.seal('anything')
    // The process umask can clear group/other bits only; the file must carry
    // the owner-only bits the write set.
    expect(statSync(keyPath).mode & 0o777).toBe(0o600)
  })

  it('rejects opening with a key file of the wrong length', async () => {
    const dir = join(root, 'short-key')
    const keyPath = join(dir, 'credential.key')
    mkdirSync(dir, { recursive: true })
    writeFileSync(keyPath, Buffer.alloc(8, 1), { mode: 0o600 })
    const box = createFileKeySecretBox(keyPath)
    const sealed = await createFileKeySecretBox(join(root, 'short-key-other', 'credential.key')).seal('x')
    await expect(box.open(sealed)).rejects.toMatchObject({ code: 'SECRET_LOCKED' })
  })
})
