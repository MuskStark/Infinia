import { type CloudStore, type Clock, EntitlementListSchema, type EntitlementList, JsonValueSchema, type Entitlement, PackageIdSchema } from '@infinia/v2-protocol'
import { z } from 'zod'

import { CloudError } from './errors.js'
import { type Mutex } from './mutex.js'
import {
  type AccountRow,
  AccountRowSchema,
  ACCOUNTS,
  EntitlementRowSchema,
  type EntitlementRow,
  ENTITLEMENTS,
  entitlementKey,
  PACKAGES,
  PackageRowSchema,
  readRow,
} from './rows.js'

/**
 * The store entitlement service (specs/store R27 〔2026-12-13 补 · 付费预留〕):
 * the paid-download reservation. Rows live in the `entitlements` collection,
 * keyed `<accountId>@<packageId>`. There is no purchase flow — the only
 * writer is the admin command line (`grant` / `revoke`, both via the direct
 * store like every management surface); the HTTP side is read-only:
 * `hasValid` backs the download enforcement and `listForAccount` serves
 * `GET /api/v1/account/entitlements`.
 */

/** The public view of a row (specs/account「Entitlement」): no account id —
 * the reader is always the owner. */
function toEntitlement(row: EntitlementRow): Entitlement {
  return { packageId: row.packageId, expiresAt: row.expiresAt, source: row.source }
}

/** True when `expiresAt` is null (no expiry) or still in the future. */
function notExpired(expiresAt: string | null, nowMs: number): boolean {
  return expiresAt === null || new Date(expiresAt).getTime() > nowMs
}

export interface EntitlementServiceOptions {
  store: CloudStore
  clock: Clock
  mutex: Mutex
}

export class EntitlementService {
  private readonly store: CloudStore
  private readonly clock: Clock
  private readonly mutex: Mutex

  constructor(options: EntitlementServiceOptions) {
    this.store = options.store
    this.clock = options.clock
    this.mutex = options.mutex
  }

  /** The valid entitlement of one account for one package, or `null`. */
  async validOf(accountId: string, packageId: string): Promise<EntitlementRow | null> {
    const row = await readRow(this.store, ENTITLEMENTS, entitlementKey(accountId, packageId), EntitlementRowSchema)
    if (row === null) return null
    return notExpired(row.expiresAt, this.clock.now()) ? row : null
  }

  /** The download guard of specs/store R27. */
  async hasValid(accountId: string, packageId: string): Promise<boolean> {
    return (await this.validOf(accountId, packageId)) !== null
  }

  /** `GET /api/v1/account/entitlements`: the caller's own rows, unfiltered
   * (an expired grant stays visible so the account can see what lapsed). */
  async listForAccount(accountId: string): Promise<EntitlementList> {
    const items: Entitlement[] = []
    for (const doc of await this.store.find(ENTITLEMENTS, accountId)) {
      const row = EntitlementRowSchema.safeParse(doc.value)
      if (row.success) items.push(toEntitlement(row.data))
    }
    items.sort((left, right) => (left.packageId < right.packageId ? -1 : left.packageId > right.packageId ? 1 : 0))
    return EntitlementListSchema.parse({ items, nextCursor: null })
  }

  /**
   * `infinia cloud admin grant <email> <package-id> [--until <ISO>]`
   * (specs/store R27, specs/cli R14): idempotent — an existing row is
   * re-pointed at the new expiry. `untilMs: null` = permanent.
   */
  async adminGrant(input: { email: string; packageId: string; untilMs: number | null }): Promise<EntitlementRow> {
    return this.mutex.run(async () => {
      const account = await this.accountByEmail(input.email)
      const packageId = PackageIdSchema.parse(input.packageId)
      await this.requirePackage(packageId)
      const now = new Date(this.clock.now()).toISOString()
      const expiresAt = input.untilMs === null ? null : new Date(input.untilMs).toISOString()
      const key = entitlementKey(account.id, packageId)
      const previous = await readRow(this.store, ENTITLEMENTS, key, EntitlementRowSchema)
      const row: EntitlementRow = {
        accountId: account.id,
        packageId,
        expiresAt,
        source: 'grant',
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
      }
      await this.store.put(ENTITLEMENTS, key, JsonValueSchema.parse(row), account.id)
      return row
    })
  }

  /** `infinia cloud admin revoke <email> <package-id>`: idempotent delete. */
  async adminRevoke(input: { email: string; packageId: string }): Promise<void> {
    return this.mutex.run(async () => {
      const account = await this.accountByEmail(input.email)
      await this.store.delete(ENTITLEMENTS, entitlementKey(account.id, input.packageId))
    })
  }

  /** The account row of an email; keyed by email, so a direct read (R21-style). */
  private async accountByEmail(email: string): Promise<AccountRow> {
    const row = await readRow(this.store, ACCOUNTS, email, AccountRowSchema)
    if (row === null) throw new CloudError('ACCOUNT_NOT_FOUND', `no account ${email}`)
    return row
  }

  private async requirePackage(packageId: string): Promise<PackageRowShape> {
    const row = await readRow(this.store, PACKAGES, packageId, PackageRowSchema)
    if (row === null) throw new CloudError('PACKAGE_NOT_FOUND', `no package ${packageId}`)
    return row
  }
}

/** The row shape of `requirePackage` (named for readability only). */
type PackageRowShape = z.output<typeof PackageRowSchema>
