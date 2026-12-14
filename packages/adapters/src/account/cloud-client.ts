import { AccountSchema, EntitlementListSchema, TokenSetSchema } from '@infinia/v2-protocol'
import type { CloudAccountClient, GuardedHttpPort } from '@infinia/v2-protocol'
import type { ZodType } from 'zod'

import { createGuardedHttp } from '../store/guarded-http.js'

/**
 * Cloud account client (card R10.9, specs/account S-24「云端：应用授权」): the
 * four OAuth calls over the shared guarded transport, with `allowPrivate`
 * taken from `resolve()` on every call so the same source configuration that
 * feeds the store governs the account traffic too. Transport failures reject
 * with `code: 'CLOUD_UNREACHABLE'`; a cloud refusal rejects with the error
 * envelope's `code` and the HTTP status.
 */

/** Where the cloud lives and whether private addresses may be reached. */
export interface CloudEndpoint {
  url: string
  allowPrivate: boolean
}

export interface CloudAccountClientDeps {
  /** The guarded transport; defaults to `createGuardedHttp()`. */
  transport?: GuardedHttpPort
  /** Per-request deadline in milliseconds; defaults to 15 seconds. */
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 15_000

function unreachable(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  return Object.assign(new Error(`CLOUD_UNREACHABLE: ${message}`), { code: 'CLOUD_UNREACHABLE' })
}

function readEnvelope(text: string): { code: string; message: string } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const error = (parsed as Record<string, unknown>).error
  if (typeof error !== 'object' || error === null) return null
  const code = (error as Record<string, unknown>).code
  if (typeof code !== 'string') return null
  const message = (error as Record<string, unknown>).message
  return { code, message: typeof message === 'string' ? message : code }
}

export function createCloudAccountClient(
  resolve: () => Promise<CloudEndpoint>,
  deps: CloudAccountClientDeps = {},
): CloudAccountClient {
  const transport = deps.transport ?? createGuardedHttp()
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const request = async (
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ status: number; text: string }> => {
    let endpoint: CloudEndpoint
    try {
      endpoint = await resolve()
    } catch (error) {
      throw unreachable(error)
    }
    const base = endpoint.url.endsWith('/') ? endpoint.url.slice(0, -1) : endpoint.url
    let response
    try {
      response = await transport.request(
        `${base}${path}`,
        {
          method,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...extraHeaders },
          ...(body === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(body)) }),
          allowPrivate: endpoint.allowPrivate,
          timeoutMs,
        },
        signal,
      )
    } catch (error) {
      throw unreachable(error)
    }
    return { status: response.status, text: new TextDecoder().decode(response.body) }
  }

  const refusal = (status: number, text: string): Error => {
    const envelope = readEnvelope(text)
    if (envelope === null) throw unreachable(new Error(`unparseable cloud error envelope (HTTP ${String(status)})`))
    return Object.assign(new Error(`${envelope.code}: ${envelope.message}`), {
      code: envelope.code,
      status,
    })
  }

  const expectJson = async <T>(schema: ZodType<T>, response: { status: number; text: string }): Promise<T> => {
    if (response.status !== 200) throw refusal(response.status, response.text)
    let parsed: unknown
    try {
      parsed = JSON.parse(response.text) as unknown
    } catch {
      throw unreachable(new Error('cloud returned a non-JSON success body'))
    }
    const result = schema.safeParse(parsed)
    if (!result.success) throw unreachable(new Error('cloud response failed schema validation'))
    return result.data
  }

  return {
    async exchangeCode(input, signal) {
      const response = await request(
        'POST',
        '/api/v1/oauth/token',
        {
          grantType: 'authorization_code',
          code: input.code,
          codeVerifier: input.codeVerifier,
          redirectUri: input.redirectUri,
          deviceName: input.deviceName,
        },
        {},
        signal,
      )
      return await expectJson(TokenSetSchema, response)
    },

    async refresh(refreshToken, signal) {
      const response = await request(
        'POST',
        '/api/v1/oauth/token',
        { grantType: 'refresh_token', refreshToken },
        {},
        signal,
      )
      return await expectJson(TokenSetSchema, response)
    },

    async revoke(refreshToken, signal) {
      const response = await request('POST', '/api/v1/oauth/revoke', { refreshToken }, {}, signal)
      if (response.status !== 204) throw refusal(response.status, response.text)
    },

    async account(accessToken, signal) {
      const response = await request(
        'GET',
        '/api/v1/oauth/account',
        undefined,
        { Authorization: `Bearer ${accessToken}` },
        signal,
      )
      return await expectJson(AccountSchema, response)
    },

    async entitlements(accessToken, signal) {
      const response = await request(
        'GET',
        '/api/v1/account/entitlements',
        undefined,
        { Authorization: `Bearer ${accessToken}` },
        signal,
      )
      return await expectJson(EntitlementListSchema, response)
    },
  }
}
