import { hexOf } from './webhook-record.js'

/**
 * The webhook signature facility (S-11 R17〔2026-12-29 补 · 安全审查〕):
 * HMAC-SHA256 through WebCrypto — the standard-globals hashing facility, the
 * same one the account PKCE code uses (the agent core imports no
 * `node:crypto`) — over the signing string `<x-infinia-timestamp>\n
 * <x-infinia-event-id>\n` plus the raw request-body bytes. Extracted from
 * `WebhookService` so the service keeps the contract and this module keeps
 * the primitives (2026-12-30, file-size cap).
 */

/**
 * WebCrypto rejects views that may be backed by a `SharedArrayBuffer`; the
 * copy onto a plain ArrayBuffer matches the store domain's WebCrypto usage.
 */
export function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

/** Lowercase-hex HMAC-SHA256 over WebCrypto (the core's hashing facility). */
export async function hmacSha256Hex(key: Uint8Array, message: Uint8Array): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    copyBytes(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = await crypto.subtle.sign('HMAC', cryptoKey, copyBytes(message))
  return hexOf(new Uint8Array(digest))
}

/** Constant-time comparison; the length leaks, the content does not. */
export function signaturesEqual(candidate: string, expected: string): boolean {
  const encoder = new TextEncoder()
  const left = encoder.encode(candidate)
  const right = encoder.encode(expected)
  if (left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) diff |= (left[i] ?? 0) ^ (right[i] ?? 0)
  return diff === 0
}

/**
 * The signing string (S-11 R17〔2026-12-29 补 · 安全审查〕):
 * `<timestamp>\n<event-id>\n` + raw body, both headers verbatim as sent — a
 * captured body alone no longer verifies, so one captured request cannot be
 * replayed past the skew window.
 */
export function signingString(timestamp: string, eventId: string, rawBody: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(`${timestamp}\n${eventId}\n`)
  const signed = new Uint8Array(head.byteLength + rawBody.byteLength)
  signed.set(head)
  signed.set(rawBody, head.byteLength)
  return signed
}

/** ISO-8601 or epoch-milliseconds timestamp → ms; null when unparseable. */
export function timestampMsOf(header: string): number | null {
  if (/^\d+$/.test(header)) {
    const ms = Number(header)
    return Number.isFinite(ms) ? ms : null
  }
  const parsed = Date.parse(header)
  return Number.isNaN(parsed) ? null : parsed
}
