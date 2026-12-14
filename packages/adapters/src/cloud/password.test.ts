/// <reference types="node" />

import { scryptSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { ScryptPasswordHasher } from './password.js'

/**
 * Scrypt password hashing (specs/account R1, card R10.8): the stored format
 * `scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>`, per-password random
 * salts, and parameters that travel inside the stored string so raising the
 * defaults later never invalidates old hashes. No network.
 */

const PASSWORD = 'correct horse battery staple'

/** Builds a stored string exactly like R1's format but with custom scrypt N. */
function storedWithN(password: string, N: number): string {
  const salt = Buffer.from('0123456789abcdef', 'utf8')
  const hash = scryptSync(password, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  return `scrypt$${N}$8$1$${salt.toString('base64')}$${hash.toString('base64')}`
}

describe('ScryptPasswordHasher.hash', () => {
  it('stores the R1 format scrypt$32768$8$1$<salt>$<hash> with 16-byte salt and 32-byte hash', async () => {
    const stored = await new ScryptPasswordHasher().hash(PASSWORD)
    const parts = stored.split('$')
    expect(parts).toEqual([
      'scrypt',
      '32768', // N = 2^15
      '8', // r
      '1', // p
      expect.any(String),
      expect.any(String),
    ])
    expect(Buffer.from(parts[4] ?? '', 'base64')).toHaveLength(16)
    expect(Buffer.from(parts[5] ?? '', 'base64')).toHaveLength(32)
  })

  it('salts every hash afresh, so the same password hashes differently twice', async () => {
    const hasher = new ScryptPasswordHasher()
    const first = await hasher.hash(PASSWORD)
    const second = await hasher.hash(PASSWORD)
    expect(first).not.toBe(second)
    expect((first.split('$')[4] ?? '')).not.toBe(second.split('$')[4] ?? '')
  })
})

describe('ScryptPasswordHasher.verify', () => {
  it('accepts the right password and rejects a wrong one', async () => {
    const hasher = new ScryptPasswordHasher()
    const stored = await hasher.hash(PASSWORD)
    await expect(hasher.verify(PASSWORD, stored)).resolves.toBe(true)
    await expect(hasher.verify('wrong password', stored)).resolves.toBe(false)
  })

  it('takes the scrypt parameters from the stored string, not from the defaults', async () => {
    const hasher = new ScryptPasswordHasher()
    // A hash produced with a smaller N (as an old row might have been) still
    // verifies, because the parameters are read from the string.
    await expect(hasher.verify(PASSWORD, storedWithN(PASSWORD, 16384))).resolves.toBe(true)
    // Conversely, editing N in a freshly produced string breaks the match.
    const stored = await hasher.hash(PASSWORD)
    await expect(hasher.verify(PASSWORD, stored.replace('$32768$', '$16384$'))).resolves.toBe(false)
  })

  it('answers false (never throws) for malformed stored strings', async () => {
    const hasher = new ScryptPasswordHasher()
    const malformed = [
      '',
      PASSWORD,
      'plaintext',
      'scrypt$32768$8$1', // missing salt and hash
      'scrypt$a$b$c$xx$yy', // non-numeric parameters
      'bcrypt$32768$8$1$AAECAwQFBgcICQ==$AAECAwQFBgcICQ==', // wrong scheme
      'scrypt$32768$8$1$$AAECAwQFBgcICQ==', // empty salt
    ]
    for (const stored of malformed) {
      await expect(hasher.verify(PASSWORD, stored)).resolves.toBe(false)
    }
  })
})
