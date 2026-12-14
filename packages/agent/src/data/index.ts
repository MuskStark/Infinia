/** Data domain (specs/settings R41, 数据设置接线卡): maintenance, sync, retention. */
export { DataError, type DataErrorCode } from './errors.js'
export type { ArchiveEntry, ArchiveCodec, BackupTransportConfig, BackupTransportPort } from './ports.js'
export {
  DataBackupService,
  applyStagedRestore,
  sanitizeFileBase,
  markdownFileName,
  RESTORE_STAGING_DIR,
  TARGET_BACKUP_FILE,
  type DataBackupServiceOptions,
} from './backup.js'
export {
  SyncService,
  targetName,
  DATA_TARGETS,
  NUTSTORE_BASE_URL,
  TARGET_SECRET_PREFIX,
  type DataTargetName,
  type SyncServiceOptions,
} from './sync.js'
export {
  applyDataRetention,
  retentionCutoffIso,
  type LogPruner,
  type ArchivePurger,
  type ApplyDataRetentionDeps,
  type RetentionOutcome,
} from './retention.js'
