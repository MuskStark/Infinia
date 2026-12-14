import { type Clock, type CloudStore, JsonValueSchema } from '@infinia/v2-protocol'
import { z } from 'zod'

/** Every event specs/account R19 asks a line for. */
export const AuditActions = [
  'sign_up',
  'sign_in',
  'sign_in_failed',
  'sign_out',
  'email_verified',
  'password_reset_requested',
  'password_reset',
  'password_changed',
  'device_revoked',
  'authorize',
  'authorize_denied',
  'token_issued',
  'refresh_reuse',
  'publisher_enrolled',
] as const

export type AuditAction = (typeof AuditActions)[number]

export interface AuditEntry {
  action: AuditAction
  /** The account it concerns; `null` when there is none (a failed sign-in for an unknown email). */
  accountId: string | null
  /** The source address the request came from. */
  ip: string
}

export const AuditRowSchema = z.strictObject({
  action: z.enum(AuditActions),
  accountId: z.string().nullable(),
  ip: z.string(),
  /** ISO-8601 UTC. */
  at: z.iso.datetime(),
})
export type AuditRow = z.output<typeof AuditRowSchema>

const AUDIT = 'audit'
const KEY_WIDTH = 8

/**
 * The audit trail (specs/account R19): append-only rows in the `audit`
 * collection, keyed by time so `recent` is one sorted read. The key carries a
 * per-millisecond sequence so two lines in the same millisecond keep their
 * order.
 */
export class AuditLog {
  private readonly store: CloudStore
  private readonly clock: Clock
  private sequence = 0
  private lastMs = -1

  constructor(store: CloudStore, clock: Clock) {
    this.store = store
    this.clock = clock
  }

  async record(entry: AuditEntry): Promise<void> {
    const atMs = this.clock.now()
    this.sequence = atMs === this.lastMs ? this.sequence + 1 : 0
    this.lastMs = atMs
    const key = `${atMs.toString().padStart(16, '0')}-${this.sequence.toString().padStart(KEY_WIDTH, '0')}`
    const row = AuditRowSchema.parse({ ...entry, at: new Date(atMs).toISOString() })
    await this.store.put(AUDIT, key, JsonValueSchema.parse(row))
  }

  /** The newest `limit` lines, newest first; the key carries the order. */
  async recent(limit: number): Promise<AuditRow[]> {
    const rows = await this.store.list(AUDIT)
    return [...rows]
      .sort((left, right) => (left.key < right.key ? 1 : left.key > right.key ? -1 : 0))
      .flatMap((doc) => {
        const parsed = AuditRowSchema.safeParse(doc.value)
        return parsed.success ? [parsed.data] : []
      })
      .slice(0, Math.max(0, limit))
  }
}
