import type { JsonValue, StorePort } from '@infinia/v2-protocol'

/**
 * The `MailStore` (specs/mail 与来源实现的差异 first bullet, S-28): the email
 * domain's persistence over the host `StorePort` — one JSON document per
 * collection, under the keys below. Every later domain card (accounts,
 * contacts/tags, import, sends, records, archive) goes through this class and
 * never touches the `StorePort` directly. A missing or wrong-shaped stored
 * value reads as the fallback and never throws (a corrupted document degrades
 * to empty, it never breaks a tool call); `update` serialises
 * read-modify-write per key through a per-key promise chain, so two
 * concurrent updates of one collection apply one after the other and never
 * interleave.
 */

/** The account collection (specs/mail 概念 账户). */
export const MAIL_ACCOUNTS_KEY = 'mail.accounts'
/** The contact-tag collection (specs/mail 概念 联系人/标签). */
export const MAIL_TAGS_KEY = 'mail.tags'
/** The contact collection. */
export const MAIL_CONTACTS_KEY = 'mail.contacts'
/** The pending-send tasks (the confirmation snapshots' state machine, R20–R23). */
export const MAIL_SENDS_KEY = 'mail.sends'
/** The per-message send log (the append-only audit, R22). */
export const MAIL_SENT_LOG_KEY = 'mail.sentLog'
/** The archived-message metadata (R26/R27). */
export const MAIL_ARCHIVE_KEY = 'mail.archive'

/** Whether a stored value has the same JSON shape as the fallback document. */
function shapeMatches(value: JsonValue, fallback: JsonValue): boolean {
  if (Array.isArray(fallback)) return Array.isArray(value)
  if (fallback === null) return value === null
  if (typeof fallback === 'object') {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }
  return typeof value === typeof fallback
}

/**
 * The per-key update chains, shared across every `MailStore` over the same
 * `StorePort`: the server builds a fresh store per call, and the atomic
 * claim of `send_confirm` (specs/mail R21) relies on two concurrent calls'
 * updates of one collection applying one after the other.
 */
const updateChains = new WeakMap<StorePort, Map<string, Promise<unknown>>>()

export class MailStore {
  /** The per-key chains of THIS store, created on first update. */
  private readonly chains: Map<string, Promise<unknown>>

  constructor(private readonly store: StorePort) {
    const existing = updateChains.get(store)
    if (existing !== undefined) {
      this.chains = existing
      return
    }
    this.chains = new Map()
    updateChains.set(store, this.chains)
  }

  /**
   * The document under `key`, or `fallback` when the key is missing or the
   * stored value does not have the fallback's JSON shape. Never throws.
   */
  async read<T extends JsonValue>(key: string, fallback: T): Promise<T> {
    let stored: JsonValue | null
    try {
      stored = await this.store.get(key)
    } catch {
      return fallback
    }
    if (stored === null || stored === undefined) return fallback
    return shapeMatches(stored, fallback) ? (stored as T) : fallback
  }

  /** Upserts the document under `key`. */
  async write<T extends JsonValue>(key: string, value: T): Promise<void> {
    await this.store.set(key, value)
  }

  /**
   * Serialised read-modify-write: reads the document, applies `mutate`
   * (sync or async), writes the result and answers it. Updates of the same
   * key run one after the other — across every `MailStore` over the same
   * `StorePort` —; a failing update rejects its caller but leaves the chain
   * healthy for the next one.
   */
  async update<T extends JsonValue>(
    key: string,
    fallback: T,
    mutate: (current: T) => T | Promise<T>,
  ): Promise<T> {
    const ahead = this.chains.get(key) ?? Promise.resolve()
    const task = ahead.then(() => this.applyUpdate(key, fallback, mutate))
    this.chains.set(
      key,
      task.catch(() => undefined),
    )
    return await task
  }

  private async applyUpdate<T extends JsonValue>(
    key: string,
    fallback: T,
    mutate: (current: T) => T | Promise<T>,
  ): Promise<T> {
    const current = await this.read(key, fallback)
    const next = await mutate(current)
    await this.write(key, next)
    return next
  }
}
