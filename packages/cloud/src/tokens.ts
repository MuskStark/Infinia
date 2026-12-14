import type { ByteSource } from '@infinia/v2-protocol'

import { sha256HexOfText } from './sha256.js'

/**
 * Opaque secret tokens (specs/account「资源形状」): every token is a two-letter
 * prefix, an underscore and 43 base64url characters (32 random bytes), so a
 * token names its kind by sight and never collides across kinds. The cloud
 * stores only the SHA-256 of each one (R9, R19 of specs/store), which is what
 * {@link digestOf} computes.
 */
export const TOKEN_PREFIXES = {
  access: 'at_',
  refresh: 'rt_',
  portal: 'ps_',
  code: 'ac_',
  email: 'evt_',
} as const

export type TokenKind = keyof typeof TOKEN_PREFIXES

const TOKEN_PATTERN = /^(at|rt|ps|ac|evt)_([A-Za-z0-9_-]{43})$/

/** `true` when `text` has the exact wire shape of a token (any kind). */
export function isTokenShape(text: string): boolean {
  return TOKEN_PATTERN.test(text)
}

/** base64url without padding (RFC 4648 §5). */
export function base64Url(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/** Decodes base64url or standard base64 (with or without padding). */
export function fromBase64(text: string): Uint8Array {
  const normalized = text.replaceAll('-', '+').replaceAll('_', '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** A fresh token of the given kind: prefix + 32 bytes of the injected source. */
export function mintToken(kind: TokenKind, bytes: ByteSource): string {
  return `${TOKEN_PREFIXES[kind]}${base64Url(bytes.bytes(32))}`
}

/** The kind a token names, or `null` when it is not a token at all. */
export function tokenKindOf(token: string): TokenKind | null {
  const match = TOKEN_PATTERN.exec(token)
  if (match?.[1] === undefined) return null
  for (const kind of Object.keys(TOKEN_PREFIXES) as TokenKind[]) {
    if (TOKEN_PREFIXES[kind] === `${match[1]}_`) return kind
  }
  return null
}

/** The SHA-256 (lowercase hex) that stands in for a token at rest. */
export async function digestOf(secret: string): Promise<string> {
  return sha256HexOfText(secret)
}

/**
 * String equality in time independent of where the two differ. Used where an
 * attacker can measure a comparison of a secret (specs/account R21).
 */
export function secretsEqual(left: string, right: string): boolean {
  // Compare the UTF-8 bytes and always walk the full length, success or not.
  const a = new TextEncoder().encode(left)
  const b = new TextEncoder().encode(right)
  let diff = a.length ^ b.length
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) diff |= (a[index] ?? 0) ^ (b[index] ?? 0)
  return diff === 0
}
