import {
  extensionGroup,
  parseDataSettings,
  type SettingsDocument,
  type StorePort,
  TargetStatusSchema,
  type TargetStatus,
} from '@infinia/v2-protocol'

import { DataError } from './errors.js'
import type { BackupTransportConfig, BackupTransportPort } from './ports.js'
import { TARGET_BACKUP_FILE, DataBackupService } from './backup.js'

/**
 * The cloud backup-target service (specs/settings R41, specs/web R92 修订):
 * WebDAV and 坚果云 (which is WebDAV at a fixed service address). The
 * non-secret config lives in the `ext.data` settings group; the password is a
 * write-only store value under `data/secret/<target>` — reads surface
 * `hasSecret` only (RULES R23 policy). All network I/O goes through the
 * injected {@link BackupTransportPort}.
 */

/** Store-key prefix of the target secrets; never exported or rendered. */
export const TARGET_SECRET_PREFIX = 'data/secret/'

/** Target names (specs/http TargetStatus.target); anything else is 404. */
export const DATA_TARGETS = ['webdav', 'nutstore'] as const
export type DataTargetName = (typeof DATA_TARGETS)[number]

/** The fixed 坚果云 WebDAV service address (specs/settings R41). */
export const NUTSTORE_BASE_URL = 'https://dav.jianguoyun.com/dav/'

/** Resolves a target name, refusing unknown ones (specs/http 404 TARGET_NOT_FOUND). */
export function targetName(target: string): DataTargetName {
  if ((DATA_TARGETS as readonly string[]).includes(target)) return target as DataTargetName
  throw new DataError('TARGET_NOT_FOUND', `unknown backup target '${target}'`)
}

/** True when the store holds a secret for the target. */
async function readSecret(store: Pick<StorePort, 'get'>, target: DataTargetName): Promise<string | null> {
  const raw = await store.get(`${TARGET_SECRET_PREFIX}${target}`)
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const secret = (raw as Record<string, unknown>)['secret']
  return typeof secret === 'string' && secret !== '' ? secret : null
}

export interface SyncServiceOptions {
  store: StorePort
  /** The settings document source (the `ext.data` group is read per call). */
  settings: { get(): Promise<SettingsDocument> }
  transport: BackupTransportPort
  /** The packer is shared with the maintenance service (one zip code path). */
  packer: Pick<DataBackupService, 'packDataDir'>
}

export class SyncService {
  private readonly store: StorePort
  private readonly settings: SyncServiceOptions['settings']
  private readonly transport: BackupTransportPort
  private readonly packer: SyncServiceOptions['packer']

  constructor(options: SyncServiceOptions) {
    this.store = options.store
    this.settings = options.settings
    this.transport = options.transport
    this.packer = options.packer
  }

  /** One status row per target (specs/http TargetStatus). */
  async listTargets(): Promise<TargetStatus[]> {
    const document = await this.settings.get()
    const data = parseDataSettings(extensionGroup(document, 'ext.data'))
    const statuses = await Promise.all(
      DATA_TARGETS.map(async (target) =>
        TargetStatusSchema.parse({
          target,
          configured: targetConfig(data, target) !== null,
          hasSecret: (await readSecret(this.store, target)) !== null,
        }),
      ),
    )
    return statuses
  }

  /** Stores the target password (write-only; never read back, R23 policy). */
  async setSecret(target: string, secret: string): Promise<void> {
    const name = targetName(target)
    await this.store.set(`${TARGET_SECRET_PREFIX}${name}`, { secret })
  }

  /** Removes the target password. */
  async clearSecret(target: string): Promise<void> {
    const name = targetName(target)
    await this.store.delete(`${TARGET_SECRET_PREFIX}${name}`)
  }

  /** Probes the target; a failed probe answers `ok:false` + reason (TestResult). */
  async test(target: string): Promise<{ ok: boolean; error?: string }> {
    const { config, secret } = await this.resolveTarget(target)
    try {
      await this.transport.probe(config, secret)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Packs the data directory (lean per settings) and uploads the fixed name. */
  async backupTo(target: string): Promise<{ file: string }> {
    const { config, secret, lean } = await this.resolveTarget(target)
    const packed = await this.packer.packDataDir(lean)
    try {
      await this.transport.putFile(config, secret, TARGET_BACKUP_FILE, packed.bytes)
    } catch (error) {
      throw new DataError(
        'UPSTREAM_TARGET_FAILED',
        `uploading the backup to '${target}' failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    return { file: TARGET_BACKUP_FILE }
  }

  /** Downloads the fixed name and stages it for the boot-time apply. */
  async restoreFrom(target: string, stage: (bytes: Uint8Array) => Promise<void>): Promise<void> {
    const { config, secret } = await this.resolveTarget(target)
    let bytes: Uint8Array
    try {
      bytes = await this.transport.getFile(config, secret, TARGET_BACKUP_FILE)
    } catch (error) {
      throw new DataError(
        'UPSTREAM_TARGET_FAILED',
        `downloading the backup from '${target}' failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    await stage(bytes)
  }

  /** Config + secret of a target, refusing unconfigured ones (422). */
  private async resolveTarget(target: string): Promise<{ config: BackupTransportConfig; secret: string; lean: boolean }> {
    const name = targetName(target)
    const document = await this.settings.get()
    const data = parseDataSettings(extensionGroup(document, 'ext.data'))
    const config = targetConfig(data, name)
    if (config === null) {
      throw new DataError('UNPROCESSABLE_TARGET_UNCONFIGURED', `backup target '${name}' is not configured`)
    }
    const secret = await readSecret(this.store, name)
    if (secret === null) {
      throw new DataError('UNPROCESSABLE_TARGET_UNCONFIGURED', `backup target '${name}' has no stored password`)
    }
    return { config, secret, lean: data.leanBackup }
  }
}

/** The transport config of a configured target; `null` = unconfigured. */
function targetConfig(data: ReturnType<typeof parseDataSettings>, target: DataTargetName): BackupTransportConfig | null {
  if (target === 'webdav') {
    const webdav = data.webdav
    if (webdav === undefined || webdav.url === '') return null
    return { base: webdav.url, username: webdav.username, directory: webdav.directory }
  }
  const nutstore = data.nutstore
  if (nutstore === undefined) return null
  return { base: NUTSTORE_BASE_URL, username: nutstore.username, directory: nutstore.directory }
}
