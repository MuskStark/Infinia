import {
  FakeClock,
  FakeLogger,
  FakeStorePort,
  type CatalogDocument,
  type InstalledRecord,
  type Sha256,
  type SignedCatalog,
  type StoreConfig,
  type StoreEntry,
} from '@infinia/v2-protocol'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { CATALOG_PATH, CatalogFetcher } from './catalog.js'
import { createStoreConfigSource, emptyStoreConfig } from './config.js'
import { StoreError } from './errors.js'
import { PackageError } from '../packages/errors.js'
import { inspectIpk } from '../packages/ipk.js'
import { PluginStoreService, type InstallerLike, type StoreAccountPort } from './service.js'
import { FakeGuardedHttp, makeTestSigner, webCryptoEd25519Verifier } from './testing.js'

/**
 * The paid install flow (specs/store R27, specs/packages R21 〔2026-12-13 补 ·
 * 付费预留〕): the preview's honest `entitled` flag, the confirm refusal with
 * `FORBIDDEN_ENTITLEMENT_REQUIRED`, the bearer-token download of an entitled
 * account, and the ledger evidence. A standalone minimal harness — the main
 * service.test.ts carries the full E8–E13 one.
 */

const ISO_NOW = '2026-12-01T00:00:00.000Z'
const NOW_MS = Date.parse(ISO_NOW)
const ORIGIN = 'https://store.example'
const PACKAGE_ID = 'app.infinia.doc-tools'
const ACCESS = { mode: 'paid' as const, price: { currency: 'USD', amount: 900 } }
const ACCOUNT_ID = 'acc_000000000001'
/** The ledger evidence triple (specs/packages R21) — no `source`. */
const EVIDENCE = { accountId: ACCOUNT_ID, packageId: PACKAGE_ID, expiresAt: null }
/** The entitlement list item the wired account reads back. */
const GRANT = { ...EVIDENCE, source: 'grant' as const }

const MANIFEST = {
  kind: 'infinia-plugin',
  specVersion: 1,
  id: PACKAGE_ID,
  name: 'Doc Tools',
  description: 'Documentation tools.',
  version: '1.2.0',
  mcpServers: [{ name: 'runner', transport: 'stdio', command: 'bin/run.js' }],
} as const

function packageBytes(): Uint8Array {
  return zipSync({
    'plugin.json': strToU8(JSON.stringify(MANIFEST)),
    'bin/run.js': strToU8('#!/usr/bin/env node\n'),
  })
}

/** Deterministic content-based stand-in for the SHA-256 port (64 hex chars). */
function fakeSha256(): Sha256 {
  return async (bytes) => {
    let value = 2166136261
    for (const byte of bytes) {
      value ^= byte
      value = Math.imul(value, 16777619) >>> 0
    }
    return value.toString(16).padStart(8, '0').repeat(8)
  }
}

async function codedErrorOf(promise: Promise<unknown>): Promise<{ code: string }> {
  try {
    await promise
  } catch (error) {
    expect(error instanceof StoreError || error instanceof PackageError).toBe(true)
    return error as { code: string }
  }
  throw new Error('expected the promise to reject with a coded error')
}

/** Ledger double that keeps the entitlement evidence in its records. */
class EvidenceInstaller implements InstallerLike {
  readonly installs: Array<{ entitlement?: { accountId: string; packageId: string; expiresAt: string | null } }> = []
  private readonly ledger: InstalledRecord[] = []

  async install(input: Parameters<InstallerLike['install']>[0]): Promise<InstalledRecord> {
    this.installs.push(input.entitlement === undefined ? {} : { entitlement: input.entitlement })
    const inspection = await inspectIpk(input.bytes, { sha256: fakeSha256() })
    const record: InstalledRecord = {
      packageId: inspection.manifest.id,
      version: inspection.manifest.version,
      name: inspection.manifest.name,
      source: input.source,
      installedAt: ISO_NOW,
      sha256: inspection.sha256,
      servers: inspection.servers.map((server) => ({ id: server.id, name: server.name })),
      skills: inspection.skills,
      ...(input.entitlement === undefined ? {} : { entitlement: { ...input.entitlement } }),
    }
    this.ledger.push(record)
    return record
  }

  async uninstall(packageId: string): Promise<void> {
    const index = this.ledger.findIndex((record) => record.packageId === packageId)
    if (index !== -1) this.ledger.splice(index, 1)
  }

  async installed(): Promise<InstalledRecord[]> {
    return [...this.ledger]
  }
}

interface PaidHarness {
  http: FakeGuardedHttp
  installer: EvidenceInstaller
  service: PluginStoreService
  logger: FakeLogger
}

async function paidHarness(account: {
  accountId: string | null
  accessToken: string | null
  grants: Array<{ packageId: string; expiresAt: string | null; source: 'grant' }> | null
}): Promise<PaidHarness> {
  const clock = new FakeClock(NOW_MS)
  const logger = new FakeLogger()
  const store = new FakeStorePort()
  const sha = fakeSha256()
  const bytes = packageBytes()
  const entry: StoreEntry = {
    id: PACKAGE_ID,
    name: 'Doc Tools',
    summary: 'Documents and tools.',
    description: '# Doc Tools',
    category: 'productivity',
    iconEmoji: null,
    tags: ['docs'],
    homepage: null,
    repository: null,
    access: ACCESS,
    publisher: { name: 'Dev', verified: false },
    downloads: 10,
    latest: {
      version: '1.2.0',
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: await sha(bytes),
      size: bytes.byteLength,
      permissions: ['exec'],
      servers: 1,
      skills: 0,
    },
    versions: [],
  }
  const signer = await makeTestSigner()
  const document: CatalogDocument = { version: 1, seq: 1, generatedAt: ISO_NOW, packages: [entry] }
  const payload = JSON.stringify(document)
  const envelope: SignedCatalog = {
    payload,
    signature: { algorithm: 'Ed25519', keyId: signer.keyId, value: await signer.sign(payload) },
  }
  const env: StoreConfig = {
    url: ORIGIN,
    storeKey: JSON.stringify({ [signer.keyId]: Buffer.from(signer.publicKeyBytes).toString('base64') }),
    allowPrivate: false,
  }
  const config = createStoreConfigSource({ store, env, defaults: emptyStoreConfig(), logger })
  // The scripted paid gate (specs/store R27): the bytes go only to a request
  // carrying the wired account's bearer token.
  const http = new FakeGuardedHttp([
    {
      prefix: `${ORIGIN}${CATALOG_PATH}`,
      handle: async () => ({ status: 200, headers: { etag: '"cat-1"' }, body: new TextEncoder().encode(JSON.stringify(envelope)) }),
    },
    {
      prefix: `${ORIGIN}/api/v1/store/packages`,
      handle: async (_url, init) => {
        const authorized = account.accessToken !== null && init.headers?.authorization === `Bearer ${account.accessToken}`
        if (!authorized) {
          return {
            status: 403,
            headers: {},
            body: new TextEncoder().encode(JSON.stringify({ error: { code: 'FORBIDDEN_ENTITLEMENT_REQUIRED', message: 'no entitlement' } })),
          }
        }
        return { status: 200, headers: {}, body: bytes }
      },
    },
  ])
  const fetcher = new CatalogFetcher({ config, store, http, verify: webCryptoEd25519Verifier(), clock, logger })
  const installer = new EvidenceInstaller()
  const port: StoreAccountPort = {
    accountId: async () => account.accountId,
    accessToken: async () => account.accessToken,
    entitlements: async () => (account.grants === null ? null : { items: account.grants, nextCursor: null }),
  }
  const service = new PluginStoreService({
    catalog: fetcher,
    http,
    installer,
    readLocalFile: async () => bytes,
    sha256: sha,
    account: () => port,
    clock,
    logger,
  })
  return { http, installer, service, logger }
}

describe('paid install (specs/store R27, specs/packages R21 〔2026-12-13 补 · 付费预留〕)', () => {
  it('a paid entry without entitlement previews honestly (entitled:false, catalog permissions) and confirm refuses', async () => {
    const h = await paidHarness({ accountId: null, accessToken: null, grants: null })
    const preview = await h.service.install(PACKAGE_ID, 'latest', {})
    expect(preview.kind).toBe('preview')
    if (preview.kind !== 'preview') return
    expect(preview.preview.entitled).toBe(false)
    expect(preview.preview.permissions).toEqual(['exec'])
    expect(h.http.calls.filter((call) => call.url.includes('/download'))).toHaveLength(1)
    expect(h.installer.installs).toEqual([])

    const refusal = await codedErrorOf(h.service.install(PACKAGE_ID, 'latest', { confirm: true }))
    expect(refusal.code).toBe('FORBIDDEN_ENTITLEMENT_REQUIRED')
    expect(h.installer.installs).toEqual([])
  })

  it('with a grant, the download rides the bearer token and the record carries the evidence', async () => {
    const h = await paidHarness({ accountId: ACCOUNT_ID, accessToken: 'at_live', grants: [GRANT] })
    const preview = await h.service.install(PACKAGE_ID, 'latest', {})
    expect(preview.kind).toBe('preview')
    if (preview.kind !== 'preview') return
    expect(preview.preview.entitled).toBe(true)
    expect(preview.preview.permissions).toEqual(['exec'])

    const download = h.http.calls.find((call) => call.url.includes('/download'))
    expect(download?.init.headers?.authorization).toBe('Bearer at_live')

    const done = await h.service.install(PACKAGE_ID, 'latest', { confirm: true })
    expect(done.kind).toBe('installed')
    if (done.kind !== 'installed') return
    expect(done.record.entitlement).toEqual(EVIDENCE)
    expect(h.installer.installs).toEqual([{ entitlement: EVIDENCE }])
    const ledger = await h.installer.installed()
    expect(ledger[0]?.entitlement).toEqual(EVIDENCE)
  })

  it('an expiry travels verbatim; a missing row installs without evidence and warns', async () => {
    const expiring = { ...GRANT, expiresAt: '2027-06-01T00:00:00.000Z' }
    const h = await paidHarness({ accountId: ACCOUNT_ID, accessToken: 'at_live', grants: [expiring] })
    const done = await h.service.install(PACKAGE_ID, 'latest', { confirm: true })
    expect(done.kind).toBe('installed')
    if (done.kind !== 'installed') return
    expect(done.record.entitlement).toEqual({ accountId: ACCOUNT_ID, packageId: PACKAGE_ID, expiresAt: expiring.expiresAt })

    const unwired = await paidHarness({ accountId: ACCOUNT_ID, accessToken: 'at_live', grants: [] })
    const other = await unwired.service.install(PACKAGE_ID, 'latest', { confirm: true })
    expect(other.kind).toBe('installed')
    if (other.kind !== 'installed') return
    expect(other.record.entitlement).toBeUndefined()
    expect(unwired.logger.entries.some((entry) => entry.level === 'warn' && entry.message.includes('entitlement evidence'))).toBe(true)
  })
})
