/// <reference types="node" />

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

import type { PasswordHasher } from '@infinia/v2-protocol'

/**
 * Scrypt password hashing (specs/account R1, card R10.8). The stored string
 * `scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>` carries its own
 * parameters, so `verify` recomputes with whatever the string says and
 * raising the defaults later never invalidates an old hash.
 */

/** Generation-time defaults (R1): N = 2^15, r = 8, p = 1, 32-byte key. */
const N = 32768
const R = 8
const P = 1
const KEY_BYTES = 32
const SALT_BYTES = 16

/**
 * Node's scrypt default `maxmem` (32 MiB) sits exactly at N=32768×r=8's
 * cost, so any future parameter bump would start throwing; the headroom
 * keeps both hashing and verification working for higher N read from a
 * stored string.
 */
const MAX_MEM = 64 * 1024 * 1024

/** Promise wrapper over the callback `scrypt`, typed without promisify. */
function scryptKey(password: string, salt: Buffer, keyBytes: number, cost: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyBytes, { ...cost, maxmem: MAX_MEM }, (error, derivedKey) => {
      if (error !== null) reject(error)
      else resolve(derivedKey)
    })
  })
}

/**
 * The `PasswordHasher` port over `node:crypto` scrypt (specs/account R1).
 * `verify` never throws: a malformed stored string is simply a failed
 * verification, and parameters are parsed from the string on every call.
 */
export class ScryptPasswordHasher implements PasswordHasher {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES)
    const hash = await scryptKey(password, salt, KEY_BYTES, { N, r: R, p: P })
    return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`
  }

  async verify(password: string, stored: string): Promise<boolean> {
    const parts = stored.split('$')
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false
    const [scheme, nText, rText, pText, saltText, hashText] = parts
    if (scheme !== 'scrypt' || saltText === undefined || hashText === undefined || saltText === '' || hashText === '') {
      return false
    }
    const cost = { N: Number(nText), r: Number(rText), p: Number(pText) }
    if (!Number.isInteger(cost.N) || !Number.isInteger(cost.r) || !Number.isInteger(cost.p) || cost.N <= 0 || cost.r <= 0 || cost.p <= 0) {
      return false
    }
    const salt = Buffer.from(saltText, 'base64')
    const expected = Buffer.from(hashText, 'base64')
    if (expected.length === 0) return false
    try {
      const actual = await scryptKey(password, salt, expected.length, cost)
      return actual.length === expected.length && timingSafeEqual(actual, expected)
    } catch {
      // Unusable cost parameters (e.g. not a power of two) fail verification.
      return false
    }
  }
}
