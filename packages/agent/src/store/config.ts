import {
  JsonValueSchema,
  StoreConfigSchema,
  UpdateStoreConfigBodySchema,
  type Logger,
  type StoreConfig,
  type StorePort,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import { StoreError } from './errors.js'

/**
 * The one configuration the account and store domains share (specs/store R1):
 * persisted user settings under one `StorePort` key, layered with the
 * environment-derived values and the built-in defaults the composition root
 * hands in. The core never touches `process.env` or files.
 */

/** Settings key holding the user's `StoreConfig` (R1). */
export const STORE_CONFIG_KEY = 'store/config'

/** The untouched configuration: empty origin and key table, private hosts refused. */
export function emptyStoreConfig(): StoreConfig {
  return { url: '', storeKey: '', allowPrivate: false }
}

/** Decoded trust table: keyId → raw 32-byte Ed25519 public key. */
export type StorePublicKeys = Record<string, Uint8Array>

/** The origin the store traffic actually uses: R1 precedence with `storeKey` decoded. */
export interface ResolvedStoreSource {
  url: string
  keys: StorePublicKeys
  allowPrivate: boolean
  /** False while the resolved origin is still the empty string (nothing configured). */
  configured: boolean
}

export interface StoreConfigSourceOptions {
  store: StorePort
  /** Environment-derived values (`INFINIA_CLOUD_*`), read by the composition root. */
  env: StoreConfig
  /** Built-in official defaults; the origin stays empty until a release ships one. */
  defaults: StoreConfig
  logger: Logger
}

export interface StoreConfigSource {
  /** The persisted user configuration; a missing or corrupt key reads as unset (with a warn). */
  get(): Promise<StoreConfig>
  /** Validates a patch body, merges it over the stored configuration and persists it. */
  patch(body: unknown): Promise<StoreConfig>
  /** R1 synthesis: settings → environment → built-in defaults. */
  resolve(): Promise<ResolvedStoreSource>
}

/** Field path of the first zod issue, dotted; undefined for body-level errors. */
function firstIssuePath(error: z.ZodError): string | undefined {
  const first = error.issues[0]
  if (first === undefined) return undefined
  const parts = first.path.map((segment) => String(segment))
  return parts.length === 0 ? undefined : parts.join('.')
}

/** Decodes standard or base64url text; invalid characters decode as fewer bytes. */
export function base64ToBytes(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text.replaceAll('-', '+').replaceAll('_', '/'), 'base64'))
}

/** Parses the `{"<keyId>":"<base64>"}` text; unreadable entries are skipped with a warn. */
function parseStoreKeys(text: string, logger: Logger): StorePublicKeys {
  if (text === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    logger.warn('store key table is not JSON; no trust entries loaded', { key: STORE_CONFIG_KEY })
    return {}
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    logger.warn('store key table is not an object; no trust entries loaded', { key: STORE_CONFIG_KEY })
    return {}
  }
  const keys: StorePublicKeys = {}
  for (const [keyId, value] of Object.entries(parsed)) {
    const bytes = typeof value === 'string' && keyId !== '' ? base64ToBytes(value) : new Uint8Array(0)
    if (bytes.length !== 32) {
      logger.warn('store key table entry is not a 32-byte public key; entry skipped', { keyId })
      continue
    }
    keys[keyId] = bytes
  }
  return keys
}

export function createStoreConfigSource(options: StoreConfigSourceOptions): StoreConfigSource {
  const { store, env, defaults, logger } = options

  /** Reads the stored configuration; unreadable or corrupt behaves like unset (R1). */
  async function readStored(): Promise<StoreConfig> {
    let raw: unknown
    try {
      raw = await store.get(STORE_CONFIG_KEY)
    } catch {
      logger.warn('store config key is unreadable; treating it as unset', { key: STORE_CONFIG_KEY })
      return emptyStoreConfig()
    }
    if (raw === null) return emptyStoreConfig()
    const parsed = StoreConfigSchema.safeParse(raw)
    if (!parsed.success) {
      logger.warn('store config key is corrupt; treating it as unset', { key: STORE_CONFIG_KEY })
      return emptyStoreConfig()
    }
    return parsed.data
  }

  return {
    async get() {
      return readStored()
    },

    async patch(body) {
      const parsed = UpdateStoreConfigBodySchema.safeParse(body)
      if (!parsed.success) throw new StoreError('INVALID_BODY', undefined, firstIssuePath(parsed.error))
      const current = await readStored()
      const next: StoreConfig = {
        url: parsed.data.url ?? current.url,
        storeKey: parsed.data.storeKey ?? current.storeKey,
        allowPrivate: parsed.data.allowPrivate ?? current.allowPrivate,
      }
      await store.set(STORE_CONFIG_KEY, JsonValueSchema.parse(next))
      return next
    },

    async resolve() {
      const stored = await readStored()
      const url = stored.url !== '' ? stored.url : env.url !== '' ? env.url : defaults.url
      const keyText =
        stored.storeKey !== '' ? stored.storeKey : env.storeKey !== '' ? env.storeKey : defaults.storeKey
      return {
        url,
        keys: parseStoreKeys(keyText, logger),
        allowPrivate: stored.allowPrivate || env.allowPrivate || defaults.allowPrivate,
        configured: url !== '',
      }
    },
  }
}
