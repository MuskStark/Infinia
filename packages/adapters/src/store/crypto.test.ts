import { generateKeyPairSync, sign as nodeSign } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { sha256Of, verifyEd25519 } from './crypto.js'

/**
 * Crypto re-export tests (card R10.9, specs/store S-12 R16): the two
 * primitives come from the shared cloud adapter (card R10.8) and must behave
 * per the `Sha256` / `Ed25519Verifier` port contracts — lowercase hex digest,
 * raw 32-byte Ed25519 public keys.
 */

describe('store crypto re-exports', () => {
  it('hashes bytes to the lowercase hex SHA-256 digest', async () => {
    const digest = await sha256Of(new TextEncoder().encode('abc'))
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('verifies a raw-key Ed25519 signature over the payload bytes', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const rawPublicKey = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url')
    const payload = new TextEncoder().encode('catalog payload bytes')
    const signature = nodeSign(null, payload, privateKey)
    expect(await verifyEd25519(payload, signature, rawPublicKey)).toBe(true)
    expect(rawPublicKey.byteLength).toBe(32)

    const tampered = new TextEncoder().encode('catalog payload byteX')
    expect(await verifyEd25519(tampered, signature, rawPublicKey)).toBe(false)

    const { publicKey: other } = generateKeyPairSync('ed25519')
    const otherRaw = Buffer.from(other.export({ format: 'jwk' }).x ?? '', 'base64url')
    expect(await verifyEd25519(payload, signature, otherRaw)).toBe(false)
  })
})
