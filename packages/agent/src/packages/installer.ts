/**
 * The atomic package installer (specs/packages R8–R18, card R10.2, revised
 * 〔2026-12-12 · 复核〕): inspect → verify → development check → ledger check →
 * stage → swap → replace/remove MCP records → ledger → event, with the R12
 * rollback all-or-nothing 〔2026-12-29 补 · 安全审查〕: records are restored
 * byte-for-byte only when the file steps rolled back too, and 〔2026-12-30 补 ·
 * 安全审查〕 a rollback that cannot revert the bytes surfaces
 * `PACKAGE_INSTALL_INCOMPLETE` and persists a failure marker that startup
 * cleanup reports while protecting the only copy of the old version. Disk
 * work goes through the injected `FsPort` rooted at `dataDir`; MCP records
 * through the narrow {@link InstallerMcp} seam; the ledger lives under
 * `store/ledger`. `install`/`uninstall` are read-modify-write cycles, so they
 * serialize on an internal promise chain.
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
import {
  clearFailedInstall,
  incompleteInstallError,
  readFailedInstalls,
  recordFailedInstall,
  type FailedInstallState,
} from './install-failure.js'
import { readLedger, writeLedger } from './ledger.js'
import { packageSkillId } from './ids.js'
import { inspectIpkValidated } from './ipk.js'
import { assertValidatedExtraction, captureInflater, type ZipDirectoryEntry } from './zip-directory.js'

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
    // The validated central directory rides along so staging inflates exactly
    // the entries — names and bytes — the inspection read (R2, 〔2026-12-29
    // 补 · 安全审查〕 and 〔2026-12-30 补 · 安全审查〕).
    const { inspection, entries } = await inspectIpkValidated(input.bytes, { sha256: this.sha256 })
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
      await this.writeStaging(state.stagingDir, input.bytes, inspection.manifest, entries)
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
      // A resolved install clears any failed-install marker left by an
      // earlier broken update (R12, 〔2026-12-30 补 · 安全审查〕).
      await this.clearFailureBestEffort(id)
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
    await this.clearFailureBestEffort(packageId)
    this.emit('uninstalled', packageId, null)
  }

  /** The ledger's records, safe to mutate by the caller. */
  async installed(): Promise<InstalledRecord[]> {
    const ledger = await readLedger(this.store)
    return ledger.packages.map((record) => ({ ...record, servers: [...record.servers], skills: [...record.skills] }))
  }

  /**
   * R12's startup step: report failed installs 〔2026-12-30 补 · 安全审查〕,
   * then drop leftover `.staging-*` and `.old-*` directories — except an
   * `.old-*` a failed-install marker names: it holds the only copy of the old
   * version and must not be deleted silently.
   */
  async cleanupLeftovers(): Promise<void> {
    if ((await this.fs.stat(this.dataDir, PACKAGES_DIR)) === null) return
    const { states, unparsable } = await readFailedInstalls(this.fs, this.dataDir)
    for (const [packageId, failure] of states) {
      const old = failure.oldDir === null ? '' : `, the previous version survives only at '${failure.oldDir}'`
      this.logger.error(
        `package install of '${packageId}' is in a failed, partially completed state and needs attention: install directory '${failure.installDir}'${old}; failed step '${failure.step}' at ${failure.at}`,
        { packageId },
      )
    }
    for (const name of unparsable) {
      this.logger.error(
        `failed-install marker '${name}' under '${PACKAGES_DIR}' does not parse; resolve the failed install by hand and delete the marker`,
        { marker: name },
      )
    }
    const protectedOldDirs = new Set([...states.values()].flatMap((state) => (state.oldDir !== null ? [state.oldDir] : [])))
    for (const entry of await this.fs.listDir(this.dataDir, PACKAGES_DIR)) {
      if (entry.name.startsWith(STAGING_PREFIX)) {
        await this.fs.remove(this.dataDir, `${PACKAGES_DIR}/${entry.name}`)
        continue
      }
      if (!entry.name.startsWith(OLD_PREFIX)) continue
      if (protectedOldDirs.has(`${PACKAGES_DIR}/${entry.name}`)) continue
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
  private async writeStaging(stagingDir: string, bytes: Uint8Array, manifest: PluginManifest, validated: ReadonlyMap<string, ZipDirectoryEntry>): Promise<void> {
    const wanted = (name: string): boolean => this.isWantedEntry(name, manifest)
    const bound = captureInflater(validated, wanted)
    const parts = unzipSync(bytes, { filter: bound.filter })
    // Before a single byte lands: the inflater must not have read a second
    // central directory the inspection never validated (R2, 〔2026-12-29 补 ·
    // 安全审查〕) — otherwise a hidden `skills/x/../../…` entry would be
    // written outside `packages/<id>`. Nor may it hand out same-name entries
    // with other bytes than the validated directory records (R2, 〔2026-12-30
    // 补 · 安全审查〕); `captureInflater` already refused those in-flight.
    assertValidatedExtraction(parts, validated, wanted, bound.infos)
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
    let staged = name
    for (const skill of manifest.skills ?? []) {
      const prefix = `${skill.path}/`
      if (!name.startsWith(prefix)) continue
      const segments = skill.path.split('/').filter((segment) => segment !== '')
      const id = packageSkillId(manifest.id, segments[segments.length - 1] ?? '')
      staged = `skills/${id}/${name.slice(prefix.length)}`
      break
    }
    // Defence in depth (R8, 〔2026-12-29 补 · 安全审查〕): even if an entry name
    // slipped past the central-directory grammar, a staged path never carries
    // a parent-directory segment.
    if (staged.split('/').some((segment) => segment === '..')) {
      throw new PackageError('PACKAGE_INVALID', `entry '${name}' escapes the package directory`, 'PATH_ESCAPE', name)
    }
    return staged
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

  /**
   * R12: drop the new bytes, restore the parked old directory, undo every MCP
   * change. All-or-nothing (〔2026-12-29 补 · 安全审查〕): the records may only
   * be restored once the bytes rolled back too — old records point into
   * `packages/<id>`, so restoring them over surviving new bytes would run new
   * code under the old ledger. When a file step fails, the records stay as
   * the failed install wrote them (consistent with the bytes on disk; the
   * ledger is never written on the failure path), the error is a coded
   * `PACKAGE_INSTALL_INCOMPLETE`, and the state is persisted as a marker so
   * the next boot's `cleanupLeftovers` reports it and does not silently
   * delete the only copy of the old version (〔2026-12-30 补 · 安全审查〕).
   */
  private async rollback(state: InstallState, packageId: string): Promise<void> {
    if (state.swapped) {
      try {
        await this.fs.remove(this.dataDir, state.installDir)
      } catch (error) {
        this.warn('package rollback could not remove the new install directory', packageId, error)
        throw await this.recordIncompleteness(state, packageId, 'remove-new', error)
      }
    } else if (state.staged) {
      await this.removeBestEffort(state.stagingDir, packageId)
    }
    if (state.oldSaved) {
      try {
        await this.fs.rename(this.dataDir, state.oldDir, state.installDir)
      } catch (error) {
        this.warn('package rollback could not restore the old directory', packageId, error)
        throw await this.recordIncompleteness(state, packageId, 'restore-old', error)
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

  /**
   * Persists the failed/partial state (best effort — the fs may be the very
   * thing that is failing) and returns the coded error naming the leftovers.
   */
  private async recordIncompleteness(state: InstallState, packageId: string, step: FailedInstallState['step'], cause: unknown): Promise<Error> {
    const failure: FailedInstallState = {
      packageId,
      installDir: state.installDir,
      oldDir: state.oldSaved ? state.oldDir : null,
      step,
      at: new Date(this.clock.now()).toISOString(),
    }
    try {
      await recordFailedInstall(this.fs, this.dataDir, failure)
    } catch (markerError) {
      this.warn('package failed-install marker could not be written', packageId, markerError)
    }
    return incompleteInstallError(failure, cause)
  }

  /** A resolved install or uninstall clears the package's failure marker. */
  private async clearFailureBestEffort(packageId: string): Promise<void> {
    try {
      await clearFailedInstall(this.fs, this.dataDir, packageId)
    } catch (error) {
      this.warn('package failed-install marker could not be cleared', packageId, error)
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
