/// <reference types="node" />

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createPrivateKey, generateKeyPairSync, randomBytes, sign as nodeSign } from 'node:crypto'
import path from 'node:path'

import type { Logger, Signer } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * Ed25519 store signing key (specs/store R17, card R10.8): the key file
 * `<dataDir>/cloud/keys/store-ed25519.json` holding
 * `{ keyId, publicKey, privateKey, createdAt }` at mode 0600 — created and
 * logged on first start; a present-but-invalid file is a hard refusal
 * (silently rotating the key would move every user's trust root).
 */

/** PKCS#8 DER prefix turning a raw 32-byte Ed25519 seed into a key. */
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

/** `keyId` grammar of R17, and the base64-of-32-bytes shape of both keys. */
const KEY_ID = /^k_[0-9a-f]{8}$/
const BASE64_BYTES_32 = /^[A-Za-z0-9+/]{42}[A-Za-z0-9+/]==?$/
const SEED_BYTES = 32

/** The JSON shape persisted in the key file (R17). */
interface StoredKey {
  keyId: string
  publicKey: string
  privateKey: string
  createdAt: string
}

let tempCounter = 0

function invalid(keyFile: string, reason: string): AdapterError {
  return new AdapterError('STORE_KEY_INVALID', `signing key file '${keyFile}' is invalid: ${reason}`)
}

/** Standard base64 of exactly 32 bytes (both key fields must be this). */
function is32ByteBase64(value: unknown): value is string {
  return typeof value === 'string' && BASE64_BYTES_32.test(value) && Buffer.from(value, 'base64').length === SEED_BYTES
}

/** Validates the decoded key file; every deviation is a coded refusal. */
function parseStoredKey(raw: string, keyFile: string): StoredKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw invalid(keyFile, `not valid JSON (${error instanceof Error ? error.message : String(error)})`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw invalid(keyFile, 'not a JSON object')
  }
  const record = parsed as Record<string, unknown>
  const { keyId, publicKey, privateKey, createdAt } = record
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) throw invalid(keyFile, `'keyId' must be k_ + 8 hex characters`)
  if (!is32ByteBase64(publicKey) || !is32ByteBase64(privateKey)) {
    throw invalid(keyFile, `'publicKey' and 'privateKey' must be standard base64 of 32 bytes`)
  }
  if (typeof createdAt !== 'string') throw invalid(keyFile, `'createdAt' must be a string`)
  return { keyId, publicKey, privateKey, createdAt }
}

/** Builds the `Signer` port over a validated stored seed (R16 signature). */
function signerOf(stored: StoredKey): Signer {
  const key = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(stored.privateKey, 'base64')]),
    format: 'der',
    type: 'pkcs8',
  })
  return {
    keyId: stored.keyId,
    async sign(bytes: Uint8Array): Promise<string> {
      return nodeSign(null, bytes, key).toString('base64')
    },
  }
}

/**
 * Loads the store's Ed25519 signing key, generating and persisting a new one
 * (temp file + rename at 0600, public key logged) when absent (R17); `sign`
 * answers the base64 Ed25519 signature of the catalog envelope (R16).
 */
export async function loadOrCreateEd25519Signer(keyFile: string, logger: Logger): Promise<Signer> {
  let raw: string
  try {
    raw = await readFile(keyFile, 'utf8')
  } catch (error) {
    const missing = typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT'
    if (!missing) throw invalid(keyFile, `cannot be read (${error instanceof Error ? error.message : String(error)})`)
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' })
    const spki = publicKey.export({ format: 'der', type: 'spki' })
    const stored: StoredKey = {
      keyId: `k_${randomBytes(4).toString('hex')}`,
      publicKey: Buffer.from(spki.subarray(spki.length - SEED_BYTES)).toString('base64'),
      privateKey: Buffer.from(pkcs8.subarray(pkcs8.length - SEED_BYTES)).toString('base64'),
      createdAt: new Date().toISOString(),
    }
    await mkdir(path.dirname(keyFile), { recursive: true })
    const temp = `${keyFile}.${Date.now()}.${(tempCounter += 1)}.tmp`
    await writeFile(temp, JSON.stringify(stored), { mode: 0o600 })
    await rename(temp, keyFile)
    logger.info(`store signing key created; public key ${stored.publicKey}`, {
      keyId: stored.keyId,
      publicKey: stored.publicKey,
      keyFile,
    })
    return signerOf(stored)
  }
  return signerOf(parseStoredKey(raw, keyFile))
}
