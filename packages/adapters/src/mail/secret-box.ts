import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'

import type { SecretPort } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * The file-key secret box (specs/mail R2): the mailbox password's sealed
 * storage. One 32-byte random key lives in a `0o600` file next to the data
 * (created atomically: temp file + chmod + rename; when the rename loses a
 * race the winner on disk is re-read and used). Sealing is AES-256-GCM with a
 * fresh 12-byte nonce per value, wire format
 * `v1:<base64url nonce>:<base64url ciphertext+tag>` — the same shape the old
 * worker's `CredentialCipher` used, so nothing else parses. Opening anything
 * that is not a valid sealed value under the current key rejects with
 * `AdapterError('SECRET_LOCKED', …)`; the caller turns that into the user's
 * "credentials are locked" message.
 */

const KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16
const MODE = 0o600
const WIRE_VERSION = 'v1'

/** Writes `content` so the mode bits are `0o600` at the moment it lands. */
async function writeSecret(target: string, content: Buffer): Promise<void> {
  const temporary = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  const handle = await open(temporary, 'w', MODE)
  try {
    await handle.writeFile(content)
    await handle.chmod(MODE)
  } finally {
    await handle.close()
  }
  try {
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

function errorLocked(message: string): AdapterError {
  return new AdapterError('SECRET_LOCKED', message)
}

/**
 * The key under `keyPath`, or `null` when it is missing or not 32 bytes.
 * A wrong-length file stays `null` (never a throw) so the caller answers
 * SECRET_LOCKED instead of crashing.
 */
async function loadKey(keyPath: string): Promise<Buffer | null> {
  let key: Buffer
  try {
    key = await readFile(keyPath)
  } catch {
    return null
  }
  return key.byteLength === KEY_BYTES ? key : null
}

/**
 * The key file's key, generating one when the file is missing. When the
 * rename loses a create race (another process landed its own key first) the
 * winner on disk is re-read and returned, so every box on the path seals
 * under the same key. The key file is never rewritten once it exists.
 */
async function ensureKey(keyPath: string): Promise<Buffer> {
  const existing = await loadKey(keyPath)
  if (existing !== null) return existing
  const generated = randomBytes(KEY_BYTES)
  await mkdir(path.dirname(keyPath), { recursive: true })
  try {
    await writeSecret(keyPath, generated)
  } catch {
    // A racing creator may have won the rename; the file's content decides.
    const raced = await loadKey(keyPath)
    if (raced !== null) return raced
    throw errorLocked('the key file could not be written')
  }
  // Re-read after the rename: a concurrent creator may have overwritten our
  // key with its own, and the file's content is what later boxes will load.
  const landed = await loadKey(keyPath)
  if (landed === null) throw errorLocked('the key file disappeared while it was being created')
  return landed.equals(generated) ? generated : landed
}

/** base64url without padding, the wire format's encoding. */
function encode(value: Buffer): string {
  return value.toString('base64url')
}

/**
 * The `SecretPort` backed by the AES-256-GCM key file at `keyPath` (specs/mail
 * R2). Sealed values are opaque, JSON-safe and tied to the key file's bytes —
 * losing or regenerating the file locks every stored password.
 */
export function createFileKeySecretBox(keyPath: string): SecretPort {
  const seal = async (plain: string): Promise<string> => {
    const key = await ensureKey(keyPath)
    const nonce = randomBytes(NONCE_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()])
    return `${WIRE_VERSION}:${encode(nonce)}:${encode(Buffer.concat([ciphertext, cipher.getAuthTag()]))}`
  }

  const open = async (sealed: string): Promise<string> => {
    const parts = sealed.split(':')
    if (parts.length !== 3 || parts[0] !== WIRE_VERSION) {
      throw errorLocked('the sealed value is not in a recognised format')
    }
    const key = await loadKey(keyPath)
    if (key === null) throw errorLocked('the key file is missing or unreadable')
    let nonce: Buffer
    let payload: Buffer
    try {
      nonce = Buffer.from(parts[1] ?? '', 'base64url')
      payload = Buffer.from(parts[2] ?? '', 'base64url')
    } catch {
      throw errorLocked('the sealed value is not decodable')
    }
    if (nonce.byteLength !== NONCE_BYTES || payload.byteLength <= TAG_BYTES) {
      throw errorLocked('the sealed value has an unusable length')
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce)
      decipher.setAuthTag(payload.subarray(payload.byteLength - TAG_BYTES))
      const plaintext = Buffer.concat([
        decipher.update(payload.subarray(0, payload.byteLength - TAG_BYTES)),
        decipher.final(),
      ])
      return plaintext.toString('utf8')
    } catch {
      throw errorLocked('the sealed value failed its integrity check')
    }
  }

  return { seal, open }
}
