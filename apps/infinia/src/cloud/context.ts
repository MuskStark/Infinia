/// <reference types="node" />

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { createPackageInspector } from '@infinia/v2-agent'
import {
  AccountService,
  AuditLog,
  CatalogIssuer,
  EntitlementService,
  OAuthService,
  PublisherStoreService,
  RateLimiter,
  CLOUD_RATE_POLICIES,
  createMutex,
} from '@infinia/v2-cloud'
import type { AccountServiceOptions, Mutex } from '@infinia/v2-cloud'
import {
  ScryptPasswordHasher,
  createFileBlobStore,
  createSqliteDocStore,
  createStdLogger,
  loadOrCreateEd25519Signer,
  nodeByteSource,
  sha256Of,
} from '@infinia/v2-adapters'
import type { SqliteDocStore } from '@infinia/v2-adapters'
import type { ByteSource, Clock, CloudStore, Logger, Mailer, Signer } from '@infinia/v2-protocol'

import { createSystemClock } from '../ports/clock.js'

/**
 * The cloud composition context (card R10.20; specs/account, specs/store):
 * the one place the cloud adapters and domain services are constructed. The
 * layout under `<dataDir>/cloud/` is the spec's storage layout —
 * `cloud.sqlite`, `keys/store-ed25519.json`, `packages/<id>/<version>.ipk`
 * (specs/store R18) — and every cloud subcommand opens the same context, so
 * the on-disk files are identical whether `serve` or `seed` ran first.
 */

/** Where the cloud keeps its files under a data directory. */
export interface CloudPaths {
  dataDir: string
  cloudDir: string
  sqlitePath: string
  keyFile: string
  blobsDir: string
}

/** The spec's storage layout (specs/store R17/R18). */
export function cloudPaths(dataDir: string): CloudPaths {
  const cloudDir = join(dataDir, 'cloud')
  return {
    dataDir,
    cloudDir,
    sqlitePath: join(cloudDir, 'cloud.sqlite'),
    keyFile: join(cloudDir, 'keys', 'store-ed25519.json'),
    blobsDir: join(cloudDir, 'packages'),
  }
}

/** What `createCloudApp` and the direct-reading commands share. */
export interface CloudContext {
  paths: CloudPaths
  store: CloudStore
  signer: Signer
  audit: AuditLog
  limiter: RateLimiter
  accounts: AccountService
  oauth: OAuthService
  publisherStore: PublisherStoreService
  /** Paid-download entitlements (specs/store R27; grant/revoke + guard). */
  entitlements: EntitlementService
  issuer: CatalogIssuer
  bytes: ByteSource
  clock: Clock
  mutex: Mutex
  logger: Logger
  /** Releases the SQLite handle (SIGINT shutdown and the direct commands). */
  close(): void
}

/**
 * A logger that stays silent: the direct-reading commands (`keys show`,
 * `seed`, `admin`, `audit`) are line-oriented (spec R1) and must not mix JSON
 * log records into their streams; key creation needs no announcement there.
 */
export function silentLogger(): Logger {
  const nothing = (): void => undefined
  return { debug: nothing, info: nothing, warn: nothing, error: nothing, child: () => silentLogger() }
}

/** The mailer of `cloud serve` when no `--mail` was given (R13: mail off). */
export function unconfiguredMailer(): Mailer {
  return {
    configured: false,
    send: async () => {
      throw new Error('mail is not configured')
    },
  }
}

export interface OpenCloudOptions {
  logger?: Logger
  mailer?: Mailer
  /** The public origin mail links point at (`serve`'s `--origin`). */
  publicUrl?: string
  /**
   * Whether sign-up marks accounts verified while no mail is configured
   * (specs/account R13 补): `true` on a loopback bind, `false` behind
   * `--allow-unverified`, so publisher enrolment stays closed.
   */
  autoVerifyWithoutMail?: boolean
}

/**
 * Opens (creating) the cloud data directory and wires every service once:
 * SQLite busy-waits up to 5 s (`createSqliteDocStore`'s baked-in pragma),
 * which is the spec's concurrency answer for a serve + CLI mix on one
 * directory.
 */
export async function openCloudContext(dataDir: string, options: OpenCloudOptions = {}): Promise<CloudContext> {
  const logger = options.logger ?? silentLogger()
  const mailer = options.mailer ?? unconfiguredMailer()
  const paths = cloudPaths(dataDir)
  mkdirSync(paths.cloudDir, { recursive: true })
  const sqlite: SqliteDocStore = createSqliteDocStore(paths.sqlitePath)
  const signer = await loadOrCreateEd25519Signer(paths.keyFile, logger)
  const clock = createSystemClock()
  const mutex = createMutex()
  const bytes = nodeByteSource()
  const audit = new AuditLog(sqlite, clock)
  const limiter = new RateLimiter(CLOUD_RATE_POLICIES, clock)
  const issuer = new CatalogIssuer({ store: sqlite, signer, clock, mutex })
  // `autoVerifyWithoutMail` types against packages/cloud/dist, which may
  // predate the option (〔2026-12-13 补 · 代码审查〕); declared structurally
  // here, identical to the service's own. Simplify once the dist is rebuilt.
  const accountServiceOptions: AccountServiceOptions & { autoVerifyWithoutMail?: boolean } = {
    store: sqlite,
    hasher: new ScryptPasswordHasher(),
    mailer,
    bytes,
    limiter,
    audit,
    clock,
    mutex,
    publicUrl: options.publicUrl ?? '',
    autoVerifyWithoutMail: options.autoVerifyWithoutMail ?? true,
  }
  const accounts = new AccountService(accountServiceOptions)
  const oauth = new OAuthService({ store: sqlite, bytes, limiter, audit, clock, mutex })
  const entitlements = new EntitlementService({ store: sqlite, clock, mutex })
  const publisherStore = new PublisherStoreService({
    store: sqlite,
    blobs: createFileBlobStore(paths.blobsDir),
    issuer,
    inspect: createPackageInspector({ sha256: sha256Of }),
    entitlements,
    clock,
    mutex,
  })
  return {
    paths,
    store: sqlite,
    signer,
    audit,
    limiter,
    accounts,
    oauth,
    publisherStore,
    entitlements,
    issuer,
    bytes,
    clock,
    mutex,
    logger,
    close: () => sqlite.close(),
  }
}

/**
 * The `serve` logger: the spec's R13 dev mailer writes into the log, so the
 * cloud host gets the standard stderr JSON logger (stdout stays for the
 * startup lines, R1).
 */
export function cloudServeLogger(): Logger {
  return createStdLogger({ scope: 'cloud' })
}
