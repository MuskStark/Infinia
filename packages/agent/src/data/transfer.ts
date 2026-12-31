import { JsonValueSchema, WebhookTriggerSchema, type ByteSource, type JsonValue } from '@infinia/v2-protocol'

import { PROVIDER_ITEM_PREFIX, StoredProviderSchema } from '../providers/keys.js'
import { MCP_SERVER_ITEM_PREFIX, StoredMcpServerSchema } from '../mcp/service.js'
import { WEBHOOKS_ITEM_PREFIX, decodeStoredWebhook, hexOf, projectWebhook, type StoredWebhook } from '../runs/webhook-record.js'
import { SETTINGS_STORE_KEY, StoredDocumentSchema } from '../settings/service.js'
import { isPlainObject } from '../workflow/model.js'
import { DataError } from './errors.js'

/**
 * The KV export/import record gate (RULES R53〔2026-12-29 补 · 安全审查〕):
 * the export projects stored records through the same view shapes the HTTP
 * routes render — write-only values (the webhook signing secret, provider and
 * MCP-server `headers` values) never ride the document — and the import
 * validates every key against the owning domain's stored schema before the
 * caller writes anything, with the authority-bearing namespaces moving only on
 * the request's explicit opt-in. Extracted from `backup.ts` (500-line
 * ceiling); the service owns the document envelope and the store I/O.
 */

/** Store-key prefixes never exported or imported (RULES R23 policy). */
export const SECRET_KEY_PREFIXES = ['providers/secret/', 'data/secret/'] as const

/**
 * Authority-bearing namespaces (RULES R53): a record here can point the app
 * at an attacker-chosen upstream (provider `baseUrl`, MCP `command`/`url`) or
 * mint accepted webhook deliveries — they move only with the import body's
 * explicit `allowAuthorityChanges` opt-in.
 */
export const AUTHORITY_KEY_PREFIXES = ['providers/item/', 'mcp/servers/item/', 'webhooks/item/'] as const

/**
 * The importable webhook trigger: the route projection without the derived
 * `publicUrl`. Any `secret` a document carries is stripped before this schema
 * runs and re-minted at the write — documents never migrate HMAC key material.
 */
const ImportedWebhookSchema = WebhookTriggerSchema.omit({ publicUrl: true, secret: true })

function isAuthorityKey(key: string): boolean {
  return (AUTHORITY_KEY_PREFIXES as readonly string[]).some((prefix) => key.startsWith(prefix))
}

/**
 * The export projection of one stored value (RULES R53): webhook triggers go
 * through {@link projectWebhook} — the route view, `publicUrl` relative since
 * the document carries no base; provider and MCP-server records lose their
 * `headers` values; everything else rides verbatim. Returns `null` for a
 * corrupt webhook record — unreadable records read as absent (the domain's
 * own read rule), so its secret can never leak through a raw dump.
 */
export function exportedValueOf(key: string, value: JsonValue): JsonValue | null {
  if (key.startsWith(WEBHOOKS_ITEM_PREFIX)) {
    const stored = decodeStoredWebhook(value)
    return stored === null ? null : JsonValueSchema.parse(projectWebhook(stored))
  }
  if (key.startsWith(PROVIDER_ITEM_PREFIX) || key.startsWith(MCP_SERVER_ITEM_PREFIX)) {
    return withoutHeaders(value)
  }
  return value
}

/** The record without its write-only `headers` values (R48 policy). */
function withoutHeaders(value: JsonValue): JsonValue {
  if (!isPlainObject(value)) return value
  const { headers: _headers, ...rest } = value
  return JsonValueSchema.parse(rest)
}

/** One validated, write-ready import entry. */
export interface PreparedKey {
  readonly key: string
  readonly value: JsonValue
}

/**
 * Validates every key of an import document and returns the values to write
 * (RULES R53): secret-prefixed keys are refused (RULES R23), the authority
 * namespaces need `allowAuthorityChanges`, and each domain record is checked
 * against the owning stored schema — webhook triggers are normalized to the
 * stored shape with a freshly minted signing secret. Throws before the caller
 * writes anything, so one bad record refuses the whole import.
 */
export function prepareImportKeys(keys: Record<string, JsonValue>, allowAuthorityChanges: boolean, random: ByteSource): PreparedKey[] {
  const prepared: PreparedKey[] = []
  for (const [key, value] of Object.entries(keys)) {
    if ((SECRET_KEY_PREFIXES as readonly string[]).some((prefix) => key.startsWith(prefix))) {
      throw new DataError('INVALID_BODY', `'${key}' is a secret key and cannot be imported`)
    }
    if (isAuthorityKey(key)) {
      if (!allowAuthorityChanges) {
        throw new DataError('INVALID_BODY', `'${key}' replaces an authority-bearing record; pass allowAuthorityChanges to apply it`)
      }
      prepared.push({ key, value: authorityValueOf(key, value, random) })
      continue
    }
    prepared.push({ key, value: checkedValueOf(key, value) })
  }
  return prepared
}

/** The validated write value of an authority-namespace record. */
function authorityValueOf(key: string, value: JsonValue, random: ByteSource): JsonValue {
  if (key.startsWith(WEBHOOKS_ITEM_PREFIX)) {
    const stored = importedWebhookOf(value, random)
    if (stored === null) throw new DataError('INVALID_BODY', `'${key}' is not a webhook trigger record`)
    return JsonValueSchema.parse(stored)
  }
  if (key.startsWith(PROVIDER_ITEM_PREFIX)) {
    const parsed = StoredProviderSchema.safeParse(value)
    if (!parsed.success) throw new DataError('INVALID_BODY', `'${key}' is not a provider record`)
    return JsonValueSchema.parse(parsed.data)
  }
  const parsed = StoredMcpServerSchema.safeParse(value)
  if (!parsed.success) throw new DataError('INVALID_BODY', `'${key}' is not an MCP server record`)
  return JsonValueSchema.parse(parsed.data)
}

/** The validated write value of a non-authority key (the settings document). */
function checkedValueOf(key: string, value: JsonValue): JsonValue {
  if (key === SETTINGS_STORE_KEY) {
    const parsed = StoredDocumentSchema.safeParse(value)
    if (!parsed.success) throw new DataError('INVALID_BODY', `'${key}' is not a settings document`)
    return JsonValueSchema.parse(parsed.data)
  }
  return value
}

/**
 * The stored webhook record an import writes: the projected fields plus a
 * secret minted from the injected byte source; a carried `secret` or the
 * derived `publicUrl` never reaches it (RULES R53).
 */
function importedWebhookOf(raw: JsonValue, random: ByteSource): StoredWebhook | null {
  if (!isPlainObject(raw)) return null
  const { publicUrl: _publicUrl, secret: _secret, ...rest } = raw
  const parsed = ImportedWebhookSchema.safeParse(rest)
  if (!parsed.success) return null
  const value = parsed.data
  const stored: StoredWebhook = {
    id: value.id,
    name: value.name,
    workflowId: value.workflowId,
    enabled: value.enabled,
    createdAt: value.createdAt,
    secret: hexOf(random.bytes(32)),
  }
  if (value.input !== undefined) stored.input = value.input
  if (value.sandbox !== undefined) stored.sandbox = value.sandbox
  return stored
}
