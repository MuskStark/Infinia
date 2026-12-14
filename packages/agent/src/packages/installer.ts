/**
 * The atomic package installer (specs/packages R8–R18, card R10.2, revised
 * 〔2026-12-12 · 复核〕): inspect → verify → development check → ledger check →
 * stage → swap → replace/remove MCP records → ledger → event, with the R12
 * rollback restoring every touched record byte-for-byte. Disk work goes
 * through the injected `FsPort` rooted at `dataDir`; MCP records through the
 * narrow {@link InstallerMcp} seam; the ledger lives under `store/ledger`.
 * `install`/`uninstall` are read-modify-write cycles, so they serialize on an
 * internal promise chain.
 */
import { unzipSync } from 'fflate'
import type {
  Clock,
  CreateMcpServerBody,
  Event,
  FsPort,
  InstalledRecord,
  Logger,
  PackageInspection,
  PluginManifest,
  Sha256,
  StorePort,
} from '@infinia/v2-protocol'

import type { StoredMcpServer } from '../mcp/service.js'
import { PackageError } from './errors.js'
import { readLedger, writeLedger } from './ledger.js'
import { packageSkillId } from './ids.js'
import { inspectIpk } from './ipk.js'

const PACKAGES_DIR = 'packages'
const STAGING_PREFIX = '.staging-'
const OLD_PREFIX = '.old-'
const MANIFEST_ENTRY = 'plugin.json'

/** What the installer needs from the MCP directory service (R9/R12/R14/R15). */
export interface InstallerMcp {
  /** Writes or wholesale-replaces the record under the caller-given id (R9). */
  upsertWithId(serverId: string, body: CreateMcpServerBody): Promise<unknown>
  remove(serverId: string): Promise<unknown>
  /** The stored record of the id; `null` when unknown or builtin (R14). */
  storedOf(serverId: string): Promise<StoredMcpServer | null>
}

export interface PackageInstallerOptions {
  fs: FsPort
  store: StorePort
  /** The fs root; every path below is relative to it (R8). */
  dataDir: string
  mcp: InstallerMcp
  devPackageIds(): Promise<readonly string[]>
  /** Suffix for the `.staging-`/`.old-` directories; at least 8 hex digits. */
  randomId(): string
  sha256: Sha256
  clock: Clock
  logger: Logger
  publish?: (event: Event) => void
}

export type PackageInstallInput = {
  bytes: Uint8Array
  /** The verified catalog entry's identity; `null` for a local file (R17). */
  expect: { id: string; version: string; sha256: string } | null
  source: 'store' | 'local'
  enableServers: boolean
  /** Entitlement evidence of a paid store install (specs/packages R21 〔2026-12-13 补 · 付费预留〕). */
  entitlement?: { accountId: string; packageId: string; expiresAt: string | null }
}

/** Per-install bookkeeping the R12 rollback replays from. */
interface InstallState {
  stagingDir: string
  staged: boolean
  /** True once the staging directory was renamed onto the install dir. */
  swapped: boolean
  installDir: string
  oldDir: string
  oldSaved: boolean
  /**
   * Every MCP id this run may touch — the new manifest's servers plus the
   * old version's dropped ones — snapshotted before the first mutation.
   */
  mcpBefore: Map<string, StoredMcpServer | null>
}

/** The create body that reproduces a stored record (the id travels separately). */
function bodyOf(stored: StoredMcpServer): CreateMcpServerBody {
  return {
    name: stored.name,
    transport: stored.transport,
    enabled: stored.enabled,
    ...(stored.command !== undefined ? { command: stored.command } : {}),
    ...(stored.args !== undefined ? { args: [...stored.args] } : {}),
    ...(stored.url !== undefined ? { url: stored.url } : {}),
    ...(stored.headers !== undefined ? { headers: { ...stored.headers } } : {}),
  }
}

export class PackageInstaller {
  private readonly fs: FsPort
  private readonly store: StorePort
  private readonly dataDir: string
  private readonly mcp: InstallerMcp
  private readonly devPackageIds: () => Promise<readonly string[]>
  private readonly randomId: () => string
  private readonly sha256: Sha256
  private readonly clock: Clock
  private readonly logger: Logger
  private readonly publish: ((event: Event) => void) | undefined
  private eventSeq = 0
  private tail: Promise<unknown> = Promise.resolve()

  constructor(options: PackageInstallerOptions) {
    this.fs = options.fs
    this.store = options.store
    this.dataDir = options.dataDir
    this.mcp = options.mcp
    this.devPackageIds = options.devPackageIds
    this.randomId = options.randomId
    this.sha256 = options.sha256
    this.clock = options.clock
    this.logger = options.logger
    this.publish = options.publish
  }

  /** R12: installs and uninstalls serialize — each is a ledger read-modify-write. */
  private enqueue<T>(step: () => Promise<T>): Promise<T> {
    const next = this.tail.then(step, step)
    this.tail = next.catch(() => undefined)
    return next
  }

  install(input: PackageInstallInput): Promise<InstalledRecord> {
    return this.enqueue(() => this.installOnce(input))
  }

  uninstall(packageId: string): Promise<void> {
    return this.enqueue(() => this.uninstallOnce(packageId))
  }

  /** R12/R18: verify first, mutate atomically, roll back and rethrow on failure. */
  private async installOnce(input: PackageInstallInput): Promise<InstalledRecord> {
    const inspection = await inspectIpk(input.bytes, { sha256: this.sha256 })
    this.verifyExpect(input.expect, inspection)
    const id = inspection.manifest.id
    if ((await this.devPackageIds()).includes(id)) {
      throw new PackageError('PACKAGE_DEV_CONFLICT', `'${id}' is registered as a development package`)
    }
    const ledger = await readLedger(this.store)
    const previous = ledger.packages.find((record) => record.packageId === id)
    if (previous !== undefined && previous.version === inspection.manifest.version) {
      throw new PackageError('PACKAGE_VERSION_CONFLICT', `'${id}' ${inspection.manifest.version} is already installed`)
    }
    const state: InstallState = {
      stagingDir: `${PACKAGES_DIR}/${STAGING_PREFIX}${this.randomId()}`,
      staged: false,
      swapped: false,
      installDir: `${PACKAGES_DIR}/${id}`,
      oldDir: `${PACKAGES_DIR}/${OLD_PREFIX}${this.randomId()}`,
      oldSaved: false,
      mcpBefore: new Map(),
    }
    // Snapshot every record this run may touch before the first mutation:
    // the new manifest's servers plus the old version's dropped ones (R12).
    const goneIds = (previous?.servers ?? [])
      .map((server) => server.id)
      .filter((serverId) => !inspection.servers.some((server) => server.id === serverId))
    for (const serverId of [...inspection.servers.map((server) => server.id), ...goneIds]) {
      state.mcpBefore.set(serverId, await this.mcp.storedOf(serverId))
    }
    try {
      await this.writeStaging(state.stagingDir, input.bytes, inspection.manifest)
      state.staged = true
      // rename's target-exists semantics differ per platform: park the old
      // directory at a fresh .old- name instead of overwriting (R12).
      if (previous !== undefined && (await this.fs.stat(this.dataDir, state.installDir)) !== null) {
        await this.fs.rename(this.dataDir, state.installDir, state.oldDir)
        state.oldSaved = true
      }
      await this.fs.rename(this.dataDir, state.stagingDir, state.installDir)
      state.swapped = true
      await this.replaceRecords(inspection, input, state)
      await this.removeGoneRecords(goneIds)
      const record = this.recordOf(inspection, input)
      await writeLedger(this.store, {
        version: 1,
        packages: [...ledger.packages.filter((entry) => entry.packageId !== id), record],
      })
      if (state.oldSaved) await this.removeBestEffort(state.oldDir, id)
      this.emit(previous === undefined ? 'installed' : 'updated', id, inspection.manifest.version)
      return record
    } catch (error) {
      await this.rollback(state, id)
      if (previous !== undefined) this.emit('updated', id, previous.version)
      throw error
    }
  }

  /** R15: remove exactly what the ledger recorded, then the ledger entry. */
  private async uninstallOnce(packageId: string): Promise<void> {
    const ledger = await readLedger(this.store)
    const record = ledger.packages.find((entry) => entry.packageId === packageId)
    if (record === undefined) throw new PackageError('PACKAGE_NOT_FOUND', `'${packageId}' is not installed`)
    for (const server of record.servers) {
      if ((await this.mcp.storedOf(server.id)) === null) continue // already gone: skip
      await this.mcp.remove(server.id)
    }
    if ((await this.fs.stat(this.dataDir, `${PACKAGES_DIR}/${packageId}`)) !== null) {
      await this.fs.remove(this.dataDir, `${PACKAGES_DIR}/${packageId}`)
    }
    await writeLedger(this.store, {
      version: 1,
      packages: ledger.packages.filter((entry) => entry.packageId !== packageId),
    })
    this.emit('uninstalled', packageId, null)
  }

  /** The ledger's records, safe to mutate by the caller. */
  async installed(): Promise<InstalledRecord[]> {
    const ledger = await readLedger(this.store)
    return ledger.packages.map((record) => ({ ...record, servers: [...record.servers], skills: [...record.skills] }))
  }

  /** R12's startup step: drop leftover `.staging-*` and `.old-*` directories. */
  async cleanupLeftovers(): Promise<void> {
    if ((await this.fs.stat(this.dataDir, PACKAGES_DIR)) === null) return
    const entries = await this.fs.listDir(this.dataDir, PACKAGES_DIR)
    for (const entry of entries) {
      if (!entry.name.startsWith(STAGING_PREFIX) && !entry.name.startsWith(OLD_PREFIX)) continue
      await this.fs.remove(this.dataDir, `${PACKAGES_DIR}/${entry.name}`)
    }
  }

  /** R18/R17: the verified catalog identity is compared before any write. */
  private verifyExpect(expect: PackageInstallInput['expect'], inspection: PackageInspection): void {
    if (expect === null) return
    const matches =
      expect.id === inspection.manifest.id &&
      expect.version === inspection.manifest.version &&
      expect.sha256 === inspection.sha256
    if (!matches) throw new PackageError('PACKAGE_INTEGRITY_FAILED', 'package bytes do not match the verified catalog entry')
  }

  /** R8: writes the referenced entries only, into the staging directory. */
  private async writeStaging(stagingDir: string, bytes: Uint8Array, manifest: PluginManifest): Promise<void> {
    const parts = unzipSync(bytes, { filter: (file) => this.isWantedEntry(file.name, manifest) })
    for (const [name, content] of Object.entries(parts)) {
      await this.fs.writeBytes(this.dataDir, `${stagingDir}/${this.stagedPath(name, manifest)}`, content)
    }
  }

  private isWantedEntry(name: string, manifest: PluginManifest): boolean {
    return (
      name === MANIFEST_ENTRY ||
      (manifest.mcpServers ?? []).some((server) => server.transport === 'stdio' && server.command === name) ||
      (manifest.skills ?? []).some((skill) => name.startsWith(`${skill.path}/`))
    )
  }

  /** Skill directories land at `skills/<runtime skill id>/` regardless of their archive path (R8). */
  private stagedPath(name: string, manifest: PluginManifest): string {
    for (const skill of manifest.skills ?? []) {
      const prefix = `${skill.path}/`
      if (!name.startsWith(prefix)) continue
      const segments = skill.path.split('/').filter((segment) => segment !== '')
      const id = packageSkillId(manifest.id, segments[segments.length - 1] ?? '')
      return `skills/${id}/${name.slice(prefix.length)}`
    }
    return name
  }

  /**
   * R9/R14: one MCP record per server, replacing any previous one. A
   * same-name server keeps its stored `enabled`; `enableServers` applies to
   * servers new in this version.
   */
  private async replaceRecords(inspection: PackageInspection, input: PackageInstallInput, state: InstallState): Promise<void> {
    for (const server of inspection.servers) {
      const entry = inspection.manifest.mcpServers?.find((candidate) => candidate.name === server.name)
      if (entry === undefined) continue
      const previous = state.mcpBefore.get(server.id) ?? null
      const body: CreateMcpServerBody = {
        name: `${inspection.manifest.name} · ${server.name}`,
        transport: server.transport,
        enabled: previous === null ? input.enableServers : previous.enabled,
      }
      if (entry.url !== undefined) body.url = entry.url
      if (server.transport === 'stdio' && entry.command !== undefined) {
        body.command = `${this.dataDir}/${state.installDir}/${entry.command}`
        if (entry.args !== undefined) body.args = [...entry.args]
      }
      await this.mcp.upsertWithId(server.id, body)
    }
  }

  /** Servers the new version dropped: their records must not survive (状态机: 替换). */
  private async removeGoneRecords(goneIds: readonly string[]): Promise<void> {
    for (const id of goneIds) {
      if ((await this.mcp.storedOf(id)) === null) continue
      await this.mcp.remove(id)
    }
  }

  private recordOf(inspection: PackageInspection, input: PackageInstallInput): InstalledRecord {
    return {
      packageId: inspection.manifest.id,
      version: inspection.manifest.version,
      name: inspection.manifest.name,
      source: input.source,
      installedAt: new Date(this.clock.now()).toISOString(),
      sha256: inspection.sha256,
      servers: inspection.servers.map((server) => ({ id: server.id, name: server.name })),
      skills: inspection.skills,
      // Paid-install evidence travels verbatim into the ledger (R21); free
      // and local installs carry none.
      ...(input.entitlement !== undefined ? { entitlement: { ...input.entitlement } } : {}),
    }
  }

  /** R12: drop the new bytes, restore the parked old directory, undo every MCP change. */
  private async rollback(state: InstallState, packageId: string): Promise<void> {
    if (state.swapped) await this.removeBestEffort(state.installDir, packageId)
    else if (state.staged) await this.removeBestEffort(state.stagingDir, packageId)
    if (state.oldSaved) {
      try {
        await this.fs.rename(this.dataDir, state.oldDir, state.installDir)
      } catch (error) {
        this.warn('package rollback could not restore the old directory', packageId, error)
      }
    }
    // Byte-exact record restore: a snapshot record is re-upserted, an id
    // that had none is removed again (covers created, replaced and dropped).
    for (const [id, stored] of state.mcpBefore) {
      try {
        if (stored === null) await this.mcp.remove(id)
        else await this.mcp.upsertWithId(id, bodyOf(stored))
      } catch (error) {
        this.warn('package rollback could not restore the MCP record', packageId, error)
      }
    }
  }

  private async removeBestEffort(path: string, packageId: string): Promise<void> {
    try {
      await this.fs.remove(this.dataDir, path)
    } catch (error) {
      // A leftover survives for cleanupLeftovers; the install itself stands.
      this.warn('package cleanup step failed', packageId, error)
    }
  }

  private emit(kind: 'installed' | 'updated' | 'uninstalled', packageId: string, version: string | null): void {
    this.eventSeq += 1
    const event: Event = {
      seq: this.eventSeq,
      ts: new Date(this.clock.now()).toISOString(),
      sessionId: '',
      turnId: null,
      type: 'store.changed',
      payload: { kind, packageId, version },
    }
    this.publish?.(event)
  }

  private warn(message: string, packageId: string, error: unknown): void {
    this.logger.warn(message, { packageId, error: error instanceof Error ? error.message : String(error) })
  }
}
