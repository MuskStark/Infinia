/**
 * SHA-256 over the WebCrypto subtle API. The cloud domain imports no Node
 * built-ins; WebCrypto is a platform global (browsers, Workers, Node ≥ 19),
 * so this is the one hashing primitive the core can use directly. Passwords
 * are the exception — scrypt is not in WebCrypto, so that goes through the
 * `PasswordHasher` port (specs/account R1).
 */

/** Lowercase hex SHA-256 of the bytes. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // A fresh copy: the typed array a caller hands in may view a larger buffer
  // or a SharedArrayBuffer, neither of which every runtime accepts here.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  let hex = ''
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0')
  return hex
}

/** Lowercase hex SHA-256 of a string's UTF-8 bytes. */
export async function sha256HexOfText(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text))
}
