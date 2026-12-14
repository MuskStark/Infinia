/*
 * Model listing per wire format (S-06; 2026-12-03 补). One GET per vendor:
 *   openai-compatible  GET {baseUrl}/models           authorization: Bearer
 *   anthropic          GET {baseUrl}/v1/models        x-api-key, anthropic-version
 *   gemini             GET {baseUrl}/v1beta/models    x-goog-api-key
 * Backs `POST /providers/:id/models/sync` and the model-less connection test
 * (S-15 R24). Failures classify exactly like chat failures (same key
 * redaction), so the service maps them the same way. The key never appears
 * in a URL.
 */
import type { ProviderType } from '@infinia/v2-protocol'

import { classifyUpstreamFailure, errorMessageFromBody, redact, UpstreamError, wrapNetworkError } from './errors.js'
import { mergeExtraHeaders, type FetchLike } from './fetch-like.js'

/** One provider's connection settings, without a model. */
export interface ListModelsConnection {
  providerType: ProviderType
  baseUrl?: string
  apiKey: string
  /** S-06 R25: the provider's custom headers, merged into the listing request. */
  extraHeaders?: Record<string, string>
}

/** One model as the listing normalises it (label = display name when known). */
export interface ListedModel {
  id: string
  label?: string
}

const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1'
const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com'
const ANTHROPIC_VERSION = '2023-06-01'
const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com'
const GEMINI_API_VERSION = 'v1beta'

interface VendorRequest {
  url: string
  headers: Record<string, string>
  /** Reads the vendor's response body into models; throws on a wrong shape. */
  read(bodyText: string): ListedModel[]
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** `{"data":[{"id": "...", "display_name"?: "..."}]}` — OpenAI and Anthropic. */
function readDataArray(bodyText: string): ListedModel[] {
  const parsed: unknown = JSON.parse(bodyText)
  const data = (parsed as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) throw new Error('model listing has no data array')
  const models: ListedModel[] = []
  for (const entry of data) {
    const record = entry as Record<string, unknown>
    const id = text(record['id'])
    if (id === undefined) continue
    const label = text(record['display_name'])
    models.push(label === undefined ? { id } : { id, label })
  }
  return models
}

/** `{"models":[{"name": "models/<id>", "displayName"?: "..."}]}` — Gemini. */
function readGeminiModels(bodyText: string): ListedModel[] {
  const parsed: unknown = JSON.parse(bodyText)
  const entries = (parsed as { models?: unknown } | null)?.models
  if (!Array.isArray(entries)) throw new Error('model listing has no models array')
  const models: ListedModel[] = []
  for (const entry of entries) {
    const record = entry as Record<string, unknown>
    const name = text(record['name'])
    if (name === undefined) continue
    const label = text(record['displayName'])
    const id = name.replace(/^models\//, '')
    models.push(label === undefined ? { id } : { id, label })
  }
  return models
}

function vendorRequest(connection: ListModelsConnection): VendorRequest {
  const base = (baseUrl: string): string => baseUrl.replace(/\/+$/, '')
  switch (connection.providerType) {
    case 'openai-compatible':
      return {
        url: `${base(connection.baseUrl ?? OPENAI_DEFAULT_BASE_URL)}/models`,
        headers: mergeExtraHeaders({ authorization: `Bearer ${connection.apiKey}` }, connection.extraHeaders),
        read: readDataArray,
      }
    case 'anthropic':
      return {
        url: `${base(connection.baseUrl ?? ANTHROPIC_DEFAULT_BASE_URL)}/v1/models`,
        headers: mergeExtraHeaders(
          { 'x-api-key': connection.apiKey, 'anthropic-version': ANTHROPIC_VERSION },
          connection.extraHeaders,
        ),
        read: readDataArray,
      }
    case 'gemini':
      return {
        url: `${base(connection.baseUrl ?? GEMINI_DEFAULT_BASE_URL)}/${GEMINI_API_VERSION}/models`,
        headers: mergeExtraHeaders({ 'x-goog-api-key': connection.apiKey }, connection.extraHeaders),
        read: readGeminiModels,
      }
    default:
      throw new Error(`INVALID_PROVIDER_TYPE: ${String(connection.providerType)}`)
  }
}

/** Lists the models the upstream offers for this key; sorted by the caller. */
export async function listProviderModels(
  connection: ListModelsConnection,
  fetcher: FetchLike,
  signal: AbortSignal,
): Promise<ListedModel[]> {
  const request = vendorRequest(connection)
  let response
  try {
    response = await fetcher(request.url, { method: 'GET', headers: request.headers, signal })
  } catch (error) {
    throw wrapNetworkError(error, connection.apiKey)
  }
  if (!response.ok) {
    throw classifyUpstreamFailure({
      status: response.status,
      message: errorMessageFromBody(await response.text()),
      apiKey: connection.apiKey,
    })
  }
  try {
    return request.read(await response.text())
  } catch (error) {
    // An unreadable body is the upstream's fault, and must not read as
    // "this key has no models" (which would silently fall back to a catalog).
    const detail = error instanceof Error ? error.message : String(error)
    throw new UpstreamError('UPSTREAM_PROVIDER_FAILED', redact(`model listing unreadable: ${detail}`, connection.apiKey))
  }
}
