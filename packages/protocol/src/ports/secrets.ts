/// <reference types="node" />

/**
 * Secret port (specs/mail S-28 R2): sealed storage for small credentials
 * (mailbox passwords). The engine only ever sees sealed strings except at
 * the moment it hands a decrypted password to the mail port; sealed values
 * are never returned by a tool.
 */
export interface SecretPort {
  /** Seals UTF-8 text; the sealed form is opaque and safe to store as JSON. */
  seal(plain: string): Promise<string>
  /** Opens a sealed value; rejects when the key is missing or the value was tampered with. */
  open(sealed: string): Promise<string>
}
