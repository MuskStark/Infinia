import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, unlink } from 'node:fs/promises'
import path from 'node:path'

import type { CredentialBlob, CredentialStore } from '@infinia/v2-protocol'

/**
 * Local credential file (card R10.9, specs/account S-24 R14): the blob is
 * AES-256-GCM encrypted under a 32-byte random key in the sibling `.key`
 * file, stored as `{ version: 1, iv, data }` (base64, `data` carries the
 * ciphertext with the auth tag appended). Both files are written `0o600` via
 * temp file + chmod + rename, and any missing or undecryptable pair simply
 * reads back as `null` — sign-out-grade forgetfulness, never a throw.
 */

const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const MODE = 0o600

export const CREDENTIALS_FILE_NAME = 'credentials.json'
export const CREDENTIALS_KEY_NAME = '.key'

function isCredentialBlob(value: unknown): value is CredentialBlob {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.version === 1 &&
    typeof record.cloudUrl === 'string' &&
    record.cloudUrl.length > 0 &&
    typeof record.accessToken === 'string' &&
    record.accessToken.length > 0 &&
    typeof record.refreshToken === 'string' &&
    record.refreshToken.length > 0 &&
    typeof record.account === 'object' &&
    record.account !== null
  )
}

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

async function removeIfExists(target: string): Promise<void> {
  try {
    await unlink(target)
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT')) {
      throw error
    }
  }
}

export function createFileCredentialStore(dir: string): CredentialStore {
  const keyPath = path.join(dir, CREDENTIALS_KEY_NAME)
  const filePath = path.join(dir, CREDENTIALS_FILE_NAME)

  const loadKey = async (): Promise<Buffer | null> => {
    let key: Buffer
    try {
      key = await readFile(keyPath)
    } catch {
      return null
    }
    return key.byteLength === KEY_BYTES ? key : null
  }

  const ensureKey = async (): Promise<Buffer> => {
    const existing = await loadKey()
    if (existing !== null) return existing
    const generated = randomBytes(KEY_BYTES)
    await mkdir(dir, { recursive: true })
    await writeSecret(keyPath, generated)
    return generated
  }

  return {
    async save(blob: CredentialBlob): Promise<void> {
      const key = await ensureKey()
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(blob), 'utf8')), cipher.final()])
      const document = JSON.stringify({
        version: 1,
        iv: iv.toString('base64'),
        data: Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64'),
      })
      await mkdir(dir, { recursive: true })
      await writeSecret(filePath, Buffer.from(document, 'utf8'))
    },

    async load(): Promise<CredentialBlob | null> {
      let key: Buffer
      let document: Buffer
      try {
        key = await readFile(keyPath)
        document = await readFile(filePath)
      } catch {
        return null
      }
      try {
        if (key.byteLength !== KEY_BYTES) return null
        const parsed = JSON.parse(document.toString('utf8')) as Record<string, unknown>
        if (parsed.version !== 1 || typeof parsed.iv !== 'string' || typeof parsed.data !== 'string') return null
        const iv = Buffer.from(parsed.iv, 'base64')
        const payload = Buffer.from(parsed.data, 'base64')
        if (iv.byteLength !== IV_BYTES || payload.byteLength < TAG_BYTES) return null
        const decipher = createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAuthTag(payload.subarray(payload.byteLength - TAG_BYTES))
        const plaintext = Buffer.concat([
          decipher.update(payload.subarray(0, payload.byteLength - TAG_BYTES)),
          decipher.final(),
        ])
        const blob: unknown = JSON.parse(plaintext.toString('utf8'))
        return isCredentialBlob(blob) ? blob : null
      } catch {
        return null
      }
    },

    async clear(): Promise<void> {
      await Promise.all([removeIfExists(filePath), removeIfExists(keyPath)])
    },
  }
}
