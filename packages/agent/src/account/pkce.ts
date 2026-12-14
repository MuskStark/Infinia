import type { ByteSource } from '@infinia/v2-protocol'

/**
 * PKCE and `state` derivation (specs/account S-24「资源形状」): a public
 * client with `S256` only. `code_verifier` and `state` are the base64url of
 * 32 random bytes (43 characters, unpadded); `code_challenge` is the
 * base64url of SHA-256 over the verifier's UTF-8 bytes, hashed through
 * WebCrypto so the core never imports `node:crypto`.
 */

/** The PKCE pair submitted with the authorization request and the exchange. */
export interface PkcePair {
  codeVerifier: string
  codeChallenge: string
}

/** base64url without padding, using only Web-standard globals. */
function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** 32 random bytes → `code_verifier` (43 chars) + its S256 `code_challenge`. */
export async function makePkce(random: ByteSource): Promise<PkcePair> {
  const codeVerifier = base64url(random.bytes(32))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier))
  return { codeVerifier, codeChallenge: base64url(new Uint8Array(digest)) }
}

/** 32 random bytes → the CSRF `state` carried through the browser round-trip. */
export function randomState(random: ByteSource): string {
  return base64url(random.bytes(32))
}
