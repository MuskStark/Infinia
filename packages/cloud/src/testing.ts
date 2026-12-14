import type {
  ByteSource,
  CloudDoc,
  CloudStore,
  JsonValue,
  MailMessage,
  Mailer,
  PasswordHasher,
} from '@infinia/v2-protocol'

import { sha256HexOfText } from './sha256.js'

interface StoredDoc {
  value: JsonValue
  index: string | undefined
}

/**
 * In-memory `CloudStore` with the real semantics the cloud services rely on:
 * `insert` refuses an existing key (uniqueness), `delete` reports whether a
 * row went away (one-time consumption), `list` / `find` sort by key. Rows are
 * copied in and out so a test cannot mutate the store through a held object.
 */
export class FakeCloudStore implements CloudStore {
  private readonly collections = new Map<string, Map<string, StoredDoc>>()

  async insert(collection: string, key: string, value: JsonValue, index?: string): Promise<boolean> {
    const rows = this.rowsOf(collection)
    if (rows.has(key)) return false
    rows.set(key, { value: structuredClone(value), index })
    return true
  }

  async put(collection: string, key: string, value: JsonValue, index?: string): Promise<void> {
    this.rowsOf(collection).set(key, { value: structuredClone(value), index })
  }

  async get(collection: string, key: string): Promise<JsonValue | null> {
    const row = this.rowsOf(collection).get(key)
    return row === undefined ? null : structuredClone(row.value)
  }

  async delete(collection: string, key: string): Promise<boolean> {
    return this.rowsOf(collection).delete(key)
  }

  async list(collection: string): Promise<CloudDoc[]> {
    return this.sorted(collection).map(([key, row]) => ({ key, value: structuredClone(row.value) }))
  }

  async find(collection: string, index: string): Promise<CloudDoc[]> {
    return this.sorted(collection)
      .filter(([, row]) => row.index === index)
      .map(([key, row]) => ({ key, value: structuredClone(row.value) }))
  }

  /** Test helper: puts a row regardless of whether the key exists. */
  seed(collection: string, key: string, value: JsonValue, index?: string): void {
    this.rowsOf(collection).set(key, { value: structuredClone(value), index })
  }

  /** Test helper: the keys of a collection, sorted. */
  keysOf(collection: string): string[] {
    return this.sorted(collection).map(([key]) => key)
  }

  private rowsOf(collection: string): Map<string, StoredDoc> {
    let rows = this.collections.get(collection)
    if (rows === undefined) {
      rows = new Map()
      this.collections.set(collection, rows)
    }
    return rows
  }

  private sorted(collection: string): Array<[string, StoredDoc]> {
    return [...this.rowsOf(collection).entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  }
}

/** Captures the mail a test expects to see (the verification / reset links). */
export class FakeMailer implements Mailer {
  readonly sent: MailMessage[] = []
  configured = true
  /** When set, `send` rejects with it. */
  failWith: Error | undefined

  async send(message: MailMessage): Promise<void> {
    if (this.failWith !== undefined) throw this.failWith
    this.sent.push(message)
  }
}

/**
 * Fast stand-in for the scrypt hasher with the same contract: the parameters
 * travel inside the stored string, and `verify` reads them back.
 */
export class FakePasswordHasher implements PasswordHasher {
  async hash(password: string): Promise<string> {
    const salt = `salt-${password.length}-${Math.trunc(Math.random() * 1_000_000)}`
    const digest = await sha256HexOfText(`${salt}:${password}`)
    return `fake$${salt}$${digest}`
  }

  async verify(password: string, stored: string): Promise<boolean> {
    const [scheme, salt, digest] = stored.split('$')
    if (scheme !== 'fake' || salt === undefined || digest === undefined) return false
    return (await sha256HexOfText(`${salt}:${password}`)) === digest
  }
}

/**
 * Deterministic `ByteSource`: hands out the queued byte strings in order; a
 * call with nothing queued (or more bytes than the head of the queue) is
 * filled from a counter, so every token is still distinct.
 */
let instances = 0

export class ScriptedBytes implements ByteSource {
  private readonly queue: Uint8Array[] = []
  // Every instance draws from its own stretch of the sequence, so two
  // sources minted in one test never hand out the same bytes.
  private counter = (instances += 1) * 1_000_003
  readonly calls: number[] = []

  /** Queues the next bytes to hand out (32 per token). */
  enqueue(...chunks: Uint8Array[]): this {
    this.queue.push(...chunks)
    return this
  }

  /** Queues a token body of 43 `character`s (the base64url alphabet). */
  enqueueTokenBody(character: string): this {
    const code = character.charCodeAt(0)
    return this.enqueue(new Uint8Array(32).fill(code % 64))
  }

  bytes(count: number): Uint8Array {
    this.calls.push(count)
    const head = this.queue.shift()
    if (head !== undefined && head.byteLength >= count) return head.subarray(0, count)
    const chunk = new Uint8Array(count)
    for (let index = 0; index < count; index += 1) {
      chunk[index] = this.counter % 251
      this.counter += 1
    }
    return chunk
  }
}
