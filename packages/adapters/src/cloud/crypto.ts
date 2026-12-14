/// <reference types="node" />

import { createHash, createPublicKey, verify as nodeVerify } from 'node:crypto'

import { AdapterError } from '../errors.js'

/**
 * Cloud crypto helpers (card R10.8; specs/store R16/R17): the SHA-256 hex
 * digest behind catalog `ETag`s, Ed25519 verification against the raw
 * 32-byte public keys kept in the trust table, and the decoder for the
 * public-key encodings that table accepts. No host I/O.
 */

/** DER SPKI prefix that turns a raw Ed25519 public key into a `KeyObject`. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

/** Ed25519 signatures are exactly 64 bytes; anything else is invalid. */
const ED25519_SIGNATURE_BYTES = 64

/** Raw Ed25519 public keys are exactly 32 bytes. */
const ED25519_PUBLIC_KEY_BYTES = 32

/**
 * SHA-256 of `bytes` as lowercase hex (specs/store R16: the catalog `ETag`
 * payload digest). `digest('hex')` is lowercase by definition.
 */
export async function sha256Of(bytes: Uint8Array): Promise<string> {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Ed25519 verification over raw key material: `publicKey` is the 32 raw
 * bytes (the DER SPKI prefix is prepended here), `signature` is the 64-byte
 * signature. Lengths that cannot possibly verify — and any cryptographic
 * refusal — answer `false` instead of throwing, so callers can treat the
 * result as a plain boolean (specs/store E3: a tampered payload fails).
 */
export async function verifyEd25519(payload: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): Promise<boolean> {
  if (signature.length !== ED25519_SIGNATURE_BYTES || publicKey.length !== ED25519_PUBLIC_KEY_BYTES) {
    return false
  }
  try {
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKey)]),
      format: 'der',
      type: 'spki',
    })
    return nodeVerify(null, payload, key, Buffer.from(signature))
  } catch {
    return false
  }
}

/**
 * Decode a public key from the encodings the trust table accepts: the
 * 43-character unpadded base64url form or the 44-character standard base64
 * form with one `=` pad. Anything else — wrong alphabet, wrong length, or a
 * decoding that is not exactly 32 bytes — is a `STORE_KEY_INVALID` refusal
 * (specs/store E7: a bad `storeKey` never passes silently).
 */
export function decodeEd25519PublicKey(text: string): Uint8Array {
  let decoded: Buffer
  if (/^[A-Za-z0-9_-]{43}$/.test(text)) {
    decoded = Buffer.from(text, 'base64url')
  } else if (/^[A-Za-z0-9+/]{43}=$/.test(text)) {
    decoded = Buffer.from(text, 'base64')
  } else {
    throw new AdapterError('STORE_KEY_INVALID', `public key is neither 43-char base64url nor 44-char base64: '${text}'`)
  }
  if (decoded.length !== ED25519_PUBLIC_KEY_BYTES) {
    throw new AdapterError('STORE_KEY_INVALID', `public key decodes to ${decoded.length} bytes, expected 32`)
  }
  return new Uint8Array(decoded)
}
