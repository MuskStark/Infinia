import type { JsonValue } from '../http/workflow.js'

/**
 * Cloud ports (specs/account, specs/store). The cloud domain services in
 * `packages/cloud` reach the outside world only through these; the adapters
 * implement them (SQLite document store, SMTP, scrypt, Ed25519, the file
 * system) and tests use the in-memory fakes in `packages/cloud/src/testing`.
 */

/** One stored document of a collection. */
export interface CloudDoc {
  key: string
  value: JsonValue
}

/**
 * A document store with one indexed field per collection. Keys are unique
 * inside a collection; the index value is whatever the caller handed to
 * `insert` / `put` (replaced on every `put`).
 *
 * - `insert` resolves `false` when the key already exists — this is how a
 *   service makes a value unique (an account keyed by its email, a package
 *   version keyed by `<id>@<version>`).
 * - Every call is atomic; an implementation never yields half a document.
 */
export interface CloudStore {
  insert(collection: string, key: string, value: JsonValue, index?: string): Promise<boolean>
  put(collection: string, key: string, value: JsonValue, index?: string): Promise<void>
  get(collection: string, key: string): Promise<JsonValue | null>
  delete(collection: string, key: string): Promise<boolean>
  /** Every document of the collection, sorted by key. */
  list(collection: string): Promise<CloudDoc[]>
  /** Documents whose index equals `index`, sorted by key. */
  find(collection: string, index: string): Promise<CloudDoc[]>
}

export interface MailMessage {
  to: string
  subject: string
  html: string
  text: string
}

/** Delivers account mail. `configured` is false for the development logger. */
export interface Mailer {
  readonly configured: boolean
  send(message: MailMessage): Promise<void>
}

/** Password hashing; the parameters travel inside the stored string (S-24 R1). */
export interface PasswordHasher {
  hash(password: string): Promise<string>
  verify(password: string, stored: string): Promise<boolean>
}

/** Cryptographically random bytes; injected so tests can script token values. */
export interface ByteSource {
  bytes(count: number): Uint8Array
}

/** Signs catalog payloads with the store's Ed25519 key. */
export interface Signer {
  readonly keyId: string
  /** base64 signature over `bytes`. */
  sign(bytes: Uint8Array): Promise<string>
}

/** Stores package files (`<packageId>/<version>.ipk`). */
export interface BlobStore {
  put(key: string, bytes: Uint8Array): Promise<void>
  get(key: string): Promise<Uint8Array | null>
  delete(key: string): Promise<boolean>
}
