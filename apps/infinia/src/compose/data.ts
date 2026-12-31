import { randomBytes } from 'node:crypto'

import { createNodeFsPort, createWebDavTransport, createZipCodec } from '@infinia/v2-adapters'
import { applyDataRetention, DataBackupService, SyncService } from '@infinia/v2-agent'
import type { SessionService } from '@infinia/v2-agent'
import type { BackupTransportPort } from '@infinia/v2-agent'
import type { DataRouteDeps } from '@infinia/v2-server'
import type { ByteSource, Clock, FsPort, Logger, SettingsDocument, StorePort } from '@infinia/v2-protocol'
import { extensionGroup, parseDataSettings } from '@infinia/v2-protocol'

import { readDataDirectoryState, requestDataDirMove } from './data-directory.js'

/**
 * Data-domain wiring (数据设置接线卡, specs/settings R41): the maintenance
 * service (local backup/restore, export/import, cache/reset, markdown
 * exports) and the WebDAV/坚果云 sync service, built over the shared store,
 * a filesystem port, the store-method zip codec and the injected-fetch WebDAV
 * transport. The structurally returned deps satisfy the server's
 * `DataRouteDeps`; `applyRetention` is the boot / settings-change hook the
 * composition root calls (R41 生效点). The import's webhook-secret minting
 * draws from `node:crypto.randomBytes` (RULES R53〔2026-12-29 补 · 安全审查〕).
 */

/** Cryptographically random secret bytes (same shape as the webhook wiring). */
const nodeRandom: ByteSource = { bytes: (count) => new Uint8Array(randomBytes(count)) }

export interface DataWiringInput {
  store: StorePort
  clock: Clock
  /** The data directory the backup packs and restores into. */
  dataDir: string
  /** The settings document source (`ext.data` is read per call). */
  settings: { get(): Promise<SettingsDocument> }
  /** The session orchestrator (reset teardown, purge, markdown exports). */
  sessions: Pick<SessionService, 'list' | 'remove' | 'purgeArchived' | 'purgeArchivedBefore'>
  /** The log source's pruning half (specs/settings R41). */
  logPruner: { pruneBefore(cutoffIso: string): Promise<number> }
  /**
   * The base directory a data-directory move is recorded in (specs/settings
   * R42): the default data directory, not the one a pointer leads to.
   */
  baseDir: string
  /** Test overrides. */
  fs?: FsPort
  /** Test override of the backup transport (the real one uses global fetch). */
  transport?: BackupTransportPort
  /** Test override of the import's random byte source (RULES R53). */
  random?: ByteSource
  logger?: Logger
}

export interface DataWired {
  /** The server seam behind `/api/v1/data/*`. */
  data: DataRouteDeps
  /** Boot / settings-change hook: prunes logs + purges expired archives. */
  applyRetention: () => Promise<void>
  /** The maintenance service (exposed for tests). */
  backup: DataBackupService
}

export function wireData(input: DataWiringInput): DataWired {
  const fs = input.fs ?? createNodeFsPort()
  const backup = new DataBackupService({
    store: input.store,
    fs,
    dataDir: input.dataDir,
    codec: createZipCodec(),
    clock: input.clock,
    sessions: input.sessions,
    random: input.random ?? nodeRandom,
  })
  const sync = new SyncService({
    store: input.store,
    settings: input.settings,
    transport: input.transport ?? createWebDavTransport({ fetchImpl: (url, init) => fetch(url, init) }),
    packer: backup,
  })
  const dataSettings = async () => parseDataSettings(extensionGroup(await input.settings.get(), 'ext.data'))
  const data: DataRouteDeps = {
    dataSettings,
    backup: {
      backupToDirectory: (directory, lean) => backup.backupToDirectory(directory, lean),
      packDataDir: (lean) => backup.packDataDir(lean),
      restoreFromFile: (file) => backup.restoreFromFile(file),
      stageArchive: (bytes) => backup.stageArchive(bytes),
      exportDocument: () => backup.exportDocument(),
      importDocument: (data, mode, allowAuthorityChanges) => backup.importDocument(data, mode, allowAuthorityChanges),
      clearCache: () => backup.clearCache(),
      reset: () => backup.reset(),
      exportMarkdownToDirectory: (directory) => backup.exportMarkdownToDirectory(directory),
      combinedMarkdown: async () => backup.combinedMarkdown(),
    },
    sync: {
      listTargets: () => sync.listTargets(),
      setSecret: (target, secret) => sync.setSecret(target, secret),
      clearSecret: (target) => sync.clearSecret(target),
      test: (target) => sync.test(target),
      backupTo: (target) => sync.backupTo(target),
      restoreFrom: (target, stage) => sync.restoreFrom(target, stage),
    },
    purgeArchived: () => input.sessions.purgeArchived(),
    directory: {
      state: async () => readDataDirectoryState(input.baseDir),
      request: async (directory) => {
        requestDataDirMove(input.baseDir, input.dataDir, directory)
        return { restartRequired: true as const }
      },
    },
  }
  const applyRetention = async (): Promise<void> => {
    const outcome = await applyDataRetention({
      settings: input.settings,
      logs: input.logPruner,
      sessions: input.sessions,
      clock: input.clock,
    })
    if (outcome.prunedLogs > 0 || outcome.purgedSessions > 0) {
      input.logger?.info('data retention applied', { prunedLogs: outcome.prunedLogs, purgedSessions: outcome.purgedSessions })
    }
  }
  return { data, applyRetention, backup }
}
