import {
  InstallBodySchema,
  LocalInstallBodySchema,
  type Clock,
  type EntitlementList,
  type Event,
  type GuardedHttpResponse,
  type GuardedHttpPort,
  type InstallBody,
  type InstalledList,
  type InstalledRecord,
  type InstallPreview,
  type LocalInstallBody,
  type LocalInspection,
  type Logger,
  type PackageInspection,
  type Sha256,
  type StoreEntry,
  type UpdateCheck,
  type UpdateCheckList,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import { PackageError } from '../packages/errors.js'
import { inspectIpk } from '../packages/ipk.js'
import type { CatalogFetcher } from './catalog.js'
import { transportCodeOf } from './catalog.js'
import { comparePackageVersions } from './catalog-query.js'
import { StoreError } from './errors.js'

/**
 * The store install flow (specs/store R9–R14, R27): the two-step install and
 * the local-package route over one byte cache, the ledger-backed uninstall
 * and the SemVer update check. Downloads go through the injected guarded
 * port; inspection and install delegate to `packages/` (the real
 * `PackageInstaller` satisfies {@link InstallerLike} structurally).
 * `store.changed` frames are emitted by the installer (R14) — this service
 * publishes nothing. A paid package (specs/store R27 〔2026-12-13 补 · 付费预留〕)
 * rides the signed-in account's device token on its download and records the
 * entitlement evidence in the ledger (specs/packages R21).
 */

/**
 * What the install flow needs from the local account service (specs/account
 * R22): the signed-in account id, its device access token and its own store
 * entitlements. Provided lazily by the composition root; `undefined` (or a
 * `null` answer) reads as "not signed in", which makes a paid download
 * anonymous — the cloud answers `FORBIDDEN_ENTITLEMENT_REQUIRED`.
 */
export interface StoreAccountPort {
  accountId(): Promise<string | null>
  accessToken(): Promise<string | null>
  entitlements(): Promise<EntitlementList | null>
}

/** Path root of the package download endpoint (R10): `{url}/api/v1/store/packages/…`. */
export const DOWNLOAD_PATH = '/api/v1/store/packages'
/** Deadline of one package download (packages are at most 20 MiB, S-13). */
export const DOWNLOAD_TIMEOUT_MS = 60_000
/** Byte-cache lifetime: R9's "reuse within 5 minutes" default. */
export const DEFAULT_CACHE_TTL_MS = 300_000
/** Maximum cached downloads; each is at most 20 MiB, so the cache is bounded. */
export const BYTE_CACHE_LIMIT = 8

/**
 * What {@link PluginStoreService} needs of the installer — `PackageInstaller`
 * satisfies this structurally (specs/packages R17: `expect: null` = local).
 */
export interface InstallerLike {
  install(input: {
    bytes: Uint8Array
    /** The catalog promise compared against before any write (R18); `null` for local packages. */
    expect: { id: string; version: string; sha256: string } | null
    source: 'store' | 'local'
    enableServers: boolean
    /** Entitlement evidence of a paid store install (specs/packages R21). */
    entitlement?: { accountId: string; packageId: string; expiresAt: string | null }
  }): Promise<InstalledRecord>
  uninstall(packageId: string): Promise<void>
  installed(): Promise<InstalledRecord[]>
}

/** The two-step store install result (R9): a preview without `confirm`, a record with it. */
export type StoreInstallResult =
  | { kind: 'preview'; preview: InstallPreview }
  | { kind: 'installed'; record: InstalledRecord }

/** The same split for `POST /store/local`, previewing a {@link LocalInspection}. */
export type StoreLocalInstallResult =
  | { kind: 'preview'; preview: LocalInspection }
  | { kind: 'installed'; record: InstalledRecord }

export interface PluginStoreServiceOptions {
  catalog: CatalogFetcher
  http: GuardedHttpPort
  installer: InstallerLike
  /** Reads the picked `.ipk`; a rejection means unreadable → `PACKAGE_NOT_FOUND` (E13). */
  readLocalFile(path: string): Promise<Uint8Array>
  /** Whole-package digest port handed to `inspectIpk` (the inspection's `sha256`). */
  sha256: Sha256
  /** The local account service (specs/account R22); resolved per install. */
  account?: () => StoreAccountPort | undefined
  clock: Clock
  logger: Logger
  /** Reserved: `store.changed` frames are emitted by the installer (R14), not here. */
  publish?: (event: Event) => void
  /** Byte-cache lifetime (R9); defaults to {@link DEFAULT_CACHE_TTL_MS}. */
  cacheTtlMs?: number
}

interface CachedBytes {
  bytes: Uint8Array
  at: number
}

/** Field path of the first zod issue, dotted; undefined for body-level errors. */
function firstIssuePath(error: z.ZodError): string | undefined {
  const first = error.issues[0]
  if (first === undefined) return undefined
  const parts = first.path.map((segment) => String(segment))
  return parts.length === 0 ? undefined : parts.join('.')
}

/** Inspection refusals become `PACKAGE_INVALID` with their reason; other coded failures pass through. */
function toStoreError(error: unknown): unknown {
  if (error instanceof PackageError && error.code === 'PACKAGE_INVALID') {
    return new StoreError('PACKAGE_INVALID', error.reason)
  }
  return error
}

/** True when a non-200 download answer is the cloud's paid-access refusal (specs/store R27). */
function entitlementRefusalOf(response: GuardedHttpResponse): boolean {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(response.body)) as { error?: { code?: unknown } }
    return parsed?.error?.code === 'FORBIDDEN_ENTITLEMENT_REQUIRED'
  } catch {
    return false
  }
}

/** What the install flow needs from a catalog version. */
interface VersionMeta {
  version: string
  sha256: string
  yanked: boolean
}

/** The version metadata behind a request: `latest` reads `entry.latest` (R15's un-yanked maximum). */
function versionMetaOf(entry: StoreEntry, version: string): VersionMeta | null {
  if (version === 'latest') {
    return { version: entry.latest.version, sha256: entry.latest.sha256, yanked: false }
  }
  return entry.versions.find((candidate) => candidate.version === version) ?? null
}

export class PluginStoreService {
  private readonly catalog: CatalogFetcher
  private readonly http: GuardedHttpPort
  private readonly installer: InstallerLike
  private readonly readLocalFile: (path: string) => Promise<Uint8Array>
  private readonly sha256: Sha256
  private readonly account: (() => StoreAccountPort | undefined) | undefined
  private readonly clock: Clock
  private readonly logger: Logger
  private readonly publish: ((event: Event) => void) | undefined
  private readonly cacheTtlMs: number
  private readonly byteCache = new Map<string, CachedBytes>()

  constructor(options: PluginStoreServiceOptions) {
    this.catalog = options.catalog
    this.http = options.http
    this.installer = options.installer
    this.readLocalFile = options.readLocalFile
    this.sha256 = options.sha256
    this.account = options.account
    this.clock = options.clock
    this.logger = options.logger
    this.publish = options.publish
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  }

  /**
   * R9 two-step install of a catalog package: without `confirm` download +
   * inspect only (202 preview), with it hand the bytes to the installer (201
   * record). `version: 'latest'` reads `entry.latest`; yanked versions refuse
   * as `VERSION_NOT_FOUND` (S-12 撤回: yanked never installs anew). A paid
   * entry (specs/store R27) rides the account token on its download: the
   * preview answers `entitled:false` (permissions from the catalog entry)
   * when the cloud refused, and a confirm without entitlement fails with
   * `FORBIDDEN_ENTITLEMENT_REQUIRED`. A successful paid install records the
   * entitlement evidence in the ledger (specs/packages R21).
   */
  async install(packageId: string, version: string, body: InstallBody): Promise<StoreInstallResult> {
    const parsedBody = InstallBodySchema.safeParse(body)
    if (!parsedBody.success) throw new StoreError('INVALID_BODY', undefined, firstIssuePath(parsedBody.error))
    await this.catalog.ensureFresh()
    const entry = await this.catalog.entry(packageId)
    const meta = versionMetaOf(entry, version)
    if (meta === null || meta.yanked) throw new StoreError('VERSION_NOT_FOUND')
    const paid = entry.access?.mode === 'paid'
    const token = paid ? ((await this.accountPort()?.accessToken()) ?? null) : null
    let bytes: Uint8Array
    let entitled = !paid
    try {
      bytes = await this.storeBytes(entry.id, meta.version, token)
      entitled = true
    } catch (error) {
      if (
        paid &&
        parsedBody.data.confirm !== true &&
        error instanceof StoreError &&
        error.code === 'FORBIDDEN_ENTITLEMENT_REQUIRED'
      ) {
        const installed = await this.findInstalled(entry.id)
        const preview: InstallPreview = {
          entry,
          installed: installed ?? null,
          permissions: entry.latest.permissions,
          entitled: false,
        }
        return { kind: 'preview', preview }
      }
      throw error
    }
    const inspection = await this.inspect(bytes)
    if (parsedBody.data.confirm !== true) {
      const installed = await this.findInstalled(entry.id)
      const preview: InstallPreview = { entry, installed: installed ?? null, permissions: inspection.permissions, entitled }
      return { kind: 'preview', preview }
    }
    const entitlement = paid ? await this.entitlementEvidence(entry.id) : undefined
    try {
      const record = await this.installer.install({
        bytes,
        expect: { id: entry.id, version: meta.version, sha256: meta.sha256 },
        source: 'store',
        enableServers: parsedBody.data.enableServers ?? true,
        ...(entitlement !== undefined ? { entitlement } : {}),
      })
      return { kind: 'installed', record }
    } catch (error) {
      throw toStoreError(error)
    }
  }

  /** R9 two-step install of a local `.ipk`; bytes are cached by absolute path. */
  async installLocal(body: LocalInstallBody): Promise<StoreLocalInstallResult> {
    const parsedBody = LocalInstallBodySchema.safeParse(body)
    if (!parsedBody.success) throw new StoreError('INVALID_BODY', undefined, firstIssuePath(parsedBody.error))
    const { path, confirm, enableServers } = parsedBody.data
    const bytes = await this.localBytes(path)
    const inspection = await this.inspect(bytes)
    if (confirm !== true) {
      const manifest = inspection.manifest
      const preview: LocalInspection = {
        entry: {
          id: manifest.id,
          name: manifest.name,
          description: manifest.description,
          version: manifest.version,
          permissions: inspection.permissions,
          servers: inspection.servers.length,
          skills: inspection.skills.length,
        },
        sha256: inspection.sha256,
        size: inspection.size,
        path,
      }
      return { kind: 'preview', preview }
    }
    try {
      const record = await this.installer.install({
        bytes,
        expect: null,
        source: 'local',
        enableServers: enableServers ?? true,
      })
      return { kind: 'installed', record }
    } catch (error) {
      throw toStoreError(error)
    }
  }

  /** R13: only ledgered packages uninstall; unknown ids surface `PACKAGE_NOT_FOUND`. */
  async uninstall(packageId: string): Promise<void> {
    try {
      await this.installer.uninstall(packageId)
    } catch (error) {
      throw toStoreError(error)
    }
  }

  /** The install ledger as a single page ({@link InstalledList}). */
  async installed(): Promise<InstalledList> {
    return { items: await this.installer.installed(), nextCursor: null }
  }

  /** R11 update check: store-sourced packages whose catalog `latest` is a higher SemVer. */
  async check(): Promise<UpdateCheckList> {
    await this.catalog.ensureFresh()
    const items: UpdateCheck[] = []
    for (const record of await this.installer.installed()) {
      if (record.source !== 'store') continue
      let entry: StoreEntry
      try {
        entry = await this.catalog.entry(record.packageId)
      } catch (error) {
        if (error instanceof StoreError && error.code === 'PACKAGE_NOT_FOUND') continue
        throw error
      }
      if (comparePackageVersions(entry.latest.version, record.version) > 0) {
        items.push({
          packageId: record.packageId,
          name: entry.name,
          installedVersion: record.version,
          latestVersion: entry.latest.version,
        })
      }
    }
    return { items }
  }

  /** Inspection with the failure translation (R9: `PACKAGE_INVALID` carries the reason). */
  private async inspect(bytes: Uint8Array): Promise<PackageInspection> {
    try {
      return await inspectIpk(bytes, { sha256: this.sha256 })
    } catch (error) {
      throw toStoreError(error)
    }
  }

  /** The lazily-provided account port (specs/account R22); `undefined` = not wired. */
  private accountPort(): StoreAccountPort | undefined {
    return this.account?.()
  }

  /**
   * The ledger evidence of a paid install (specs/packages R21): account id,
   * package id and expiry from the account's own entitlement read. A read
   * that fails (offline, signed-out mid-flight) logs a warn and yields no
   * evidence — the cloud already enforced the entitlement at the download.
   */
  private async entitlementEvidence(packageId: string): Promise<InstalledRecord['entitlement']> {
    const port = this.accountPort()
    if (port === undefined) return undefined
    const accountId = await port.accountId()
    const list = await port.entitlements()
    const row = list?.items.find((candidate) => candidate.packageId === packageId)
    if (accountId === null || row === undefined) {
      this.logger.warn('paid install has no readable entitlement evidence', { packageId })
      return undefined
    }
    // Exactly the ledger evidence triple (specs/packages R21): the row's
    // `source` stays behind — the ledger records WHAT the install was based
    // on, not how it was obtained.
    return { accountId, packageId, expiresAt: row.expiresAt }
  }

  /**
   * R10 download with the R9 byte cache (key `id@version`); any failure is an
   * upstream one, except the cloud's paid-download refusal (R27), which
   * surfaces as `FORBIDDEN_ENTITLEMENT_REQUIRED`.
   */
  private async storeBytes(packageId: string, version: string, token: string | null = null): Promise<Uint8Array> {
    const key = `${packageId}@${version}`
    const cached = this.byteCache.get(key)
    if (cached !== undefined && this.clock.now() - cached.at < this.cacheTtlMs) return cached.bytes
    const source = await this.catalog.source()
    if (source.url === '') throw new StoreError('UPSTREAM_STORE_FAILED')
    const url = `${source.url}${DOWNLOAD_PATH}/${packageId}/versions/${version}/download`
    let response: GuardedHttpResponse
    try {
      response = await this.http.request(url, {
        allowPrivate: source.allowPrivate,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        ...(token !== null ? { headers: { authorization: `Bearer ${token}` } } : {}),
      })
    } catch (error) {
      this.logger.warn('package download failed at the transport level', {
        code: transportCodeOf(error) ?? null,
        packageId,
        version,
      })
      throw new StoreError('UPSTREAM_STORE_FAILED')
    }
    if (response.status !== 200) {
      if (response.status === 403 && entitlementRefusalOf(response)) {
        throw new StoreError('FORBIDDEN_ENTITLEMENT_REQUIRED')
      }
      throw new StoreError('UPSTREAM_STORE_FAILED')
    }
    // `X-Infinia-Package-Sha256` is informational only; the installer compares
    // the bytes against the catalog entry's sha256 (R10, specs/packages R18).
    this.rememberBytes(key, response.body)
    return response.body
  }

  /** The file bytes, from the path cache within the TTL or a fresh read; unreadable → `PACKAGE_NOT_FOUND`. */
  private async localBytes(path: string): Promise<Uint8Array> {
    const cached = this.byteCache.get(path)
    if (cached !== undefined && this.clock.now() - cached.at < this.cacheTtlMs) return cached.bytes
    let bytes: Uint8Array
    try {
      bytes = await this.readLocalFile(path)
    } catch (error) {
      this.logger.warn('local package file is unreadable', { path, code: transportCodeOf(error) ?? null })
      throw new StoreError('PACKAGE_NOT_FOUND')
    }
    this.rememberBytes(path, bytes)
    return bytes
  }

  /** Inserts into the byte cache, evicting the oldest entry beyond the limit. */
  private rememberBytes(key: string, bytes: Uint8Array): void {
    while (this.byteCache.size >= BYTE_CACHE_LIMIT) {
      const oldest = this.byteCache.keys().next().value
      if (oldest === undefined) break
      this.byteCache.delete(oldest)
    }
    this.byteCache.set(key, { bytes, at: this.clock.now() })
  }

  private async findInstalled(packageId: string): Promise<InstalledRecord | undefined> {
    const records = await this.installer.installed()
    return records.find((record) => record.packageId === packageId)
  }
}
