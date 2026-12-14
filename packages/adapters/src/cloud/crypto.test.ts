/// <reference types="node" />

import type { KeyObject } from 'node:crypto'
import { generateKeyPairSync, randomBytes, sign as nodeSign, verify as nodeVerify } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { AdapterError } from '../errors.js'
import { decodeEd25519PublicKey, sha256Of, verifyEd25519 } from './crypto.js'

/**
 * Cloud crypto helpers (card R10.8; specs/store R16 signature shape and R17
 * key material): SHA-256 hex digests, Ed25519 verification against a raw
 * 32-byte public key, and the accepted public-key encodings of the trust
 * table. No network, no filesystem.
 */

const PAYLOAD = new TextEncoder().encode('catalog payload')

/** A generated key pair; no encoding option, so both keys are `KeyObject`s. */
interface KeyPair {
  publicKey: KeyObject
  privateKey: KeyObject
}

/** Exports the raw 32-byte public key behind a generated key pair. */
function rawPublicKeyOf(keyPair: KeyPair): Uint8Array {
  const der = keyPair.publicKey.export({ format: 'der', type: 'spki' })
  return new Uint8Array(der.subarray(der.length - 32))
}

/** Exports the raw 32-byte Ed25519 seed behind a generated key pair. */
function rawSeedOf(keyPair: KeyPair): Uint8Array {
  const der = keyPair.privateKey.export({ format: 'der', type: 'pkcs8' })
  return new Uint8Array(der.subarray(der.length - 32))
}

describe('sha256Of', () => {
  it('digests to the lowercase hex SHA-256 of the bytes', async () => {
    // Well-known digest of the UTF-8 string "abc".
    await expect(sha256Of(new TextEncoder().encode('abc'))).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('verifyEd25519', () => {
  it('accepts a genuine signature made with the matching seed', async () => {
    const keyPair = generateKeyPairSync('ed25519')
    const signature = nodeSign(null, PAYLOAD, keyPair.privateKey)
    await expect(verifyEd25519(PAYLOAD, signature, rawPublicKeyOf(keyPair))).resolves.toBe(true)
    // Cross-check: node itself agrees, so the raw-key reconstruction is sound.
    expect(nodeVerify(null, PAYLOAD, keyPair.publicKey, signature)).toBe(true)
  })

  it('rejects a tampered payload, a tampered signature and wrong lengths without throwing', async () => {
    const keyPair = generateKeyPairSync('ed25519')
    const signature = nodeSign(null, PAYLOAD, keyPair.privateKey)
    const publicKey = rawPublicKeyOf(keyPair)
    const tamperedPayload = PAYLOAD.slice()
    tamperedPayload[0] = (tamperedPayload[0] ?? 0) ^ 1
    const tamperedSignature = Uint8Array.from(signature)
    tamperedSignature[0] = (tamperedSignature[0] ?? 0) ^ 1
    await expect(verifyEd25519(tamperedPayload, signature, publicKey)).resolves.toBe(false)
    await expect(verifyEd25519(PAYLOAD, tamperedSignature, publicKey)).resolves.toBe(false)
    // Signature of a different message under a different key never verifies.
    const otherPair = generateKeyPairSync('ed25519')
    await expect(
      verifyEd25519(PAYLOAD, nodeSign(null, PAYLOAD, otherPair.privateKey), publicKey),
    ).resolves.toBe(false)
    await expect(verifyEd25519(PAYLOAD, signature.subarray(0, 32), publicKey)).resolves.toBe(false)
    await expect(verifyEd25519(PAYLOAD, signature, publicKey.subarray(0, 31))).resolves.toBe(false)
  })
})

describe('decodeEd25519PublicKey', () => {
  it('accepts the 43-character base64url form without padding', () => {
    const bytes = randomBytes(32)
    const text = Buffer.from(bytes).toString('base64url')
    expect(text).toHaveLength(43)
    expect(Array.from(decodeEd25519PublicKey(text))).toEqual(Array.from(bytes))
  })

  it('accepts the 44-character standard base64 form with one = pad', () => {
    const bytes = randomBytes(32)
    const text = Buffer.from(bytes).toString('base64')
    expect(text).toHaveLength(44)
    expect(text.endsWith('=')).toBe(true)
    expect(Array.from(decodeEd25519PublicKey(text))).toEqual(Array.from(bytes))
  })

  it('rejects decodings that are not exactly 32 bytes with STORE_KEY_INVALID', () => {
    // base64url of 31 bytes decodes to the wrong length.
    const short = Buffer.from(randomBytes(31)).toString('base64url')
    expect(short).toHaveLength(42)
    // 33 bytes padded as 44 characters of base64url (not the accepted forms).
    const long = Buffer.from(randomBytes(33)).toString('base64url')
    expect(long).toHaveLength(44)
    for (const text of [short, long, 'not a key at all', '']) {
      expect(() => decodeEd25519PublicKey(text)).toThrow(AdapterError)
      expect(() => decodeEd25519PublicKey(text)).toThrow(/STORE_KEY_INVALID/)
    }
  })

  it('round-trips with the signer key file format (base64 of the raw bytes)', async () => {
    // specs/store R17 stores `publicKey` as base64; the trust table accepts it.
    const keyPair = generateKeyPairSync('ed25519')
    const stored = Buffer.from(rawPublicKeyOf(keyPair)).toString('base64')
    const seed = Buffer.from(rawSeedOf(keyPair))
    const signature = nodeSign(null, PAYLOAD, keyPair.privateKey)
    await expect(verifyEd25519(PAYLOAD, signature, decodeEd25519PublicKey(stored))).resolves.toBe(true)
    expect(seed).toHaveLength(32)
  })
})
