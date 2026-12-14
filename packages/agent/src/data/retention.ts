import { extensionGroup, parseDataSettings, type Clock, type SettingsDocument } from '@infinia/v2-protocol'

/**
 * Retention enforcement (specs/settings R41): the single entry point the
 * composition root calls at boot and after every settings change. Log
 * retention prunes the JSONL log through the injected `LogSource` port; the
 * archive retention purges expired archived sessions through the session
 * service. Pure orchestration — the I/O lives behind the two ports.
 */

/** The log-pruning capability the retention needs (adapters/logs source). */
export interface LogPruner {
  /** Removes entries older than the ISO cutoff; returns the removed count. */
  pruneBefore(cutoffIso: string): Promise<number>
}

/** The archive-purge capability the retention needs (session service). */
export interface ArchivePurger {
  /** Permanently removes archived sessions last updated before the cutoff. */
  purgeArchivedBefore(cutoffIso: string): Promise<number>
}

/** The ISO cutoff for a retention window in days, counted from `now`. */
export function retentionCutoffIso(days: number, clock: Clock): string {
  return new Date(clock.now() - days * 24 * 60 * 60 * 1000).toISOString()
}

export interface ApplyDataRetentionDeps {
  settings: { get(): Promise<SettingsDocument> }
  logs: LogPruner
  sessions: ArchivePurger
  clock: Clock
}

export interface RetentionOutcome {
  prunedLogs: number
  purgedSessions: number
}

/**
 * Reads `ext.data` fresh and applies both retentions (specs/settings R41):
 * log entries older than `logRetentionDays` are pruned; archived sessions
 * older than `archiveRetentionDays` are purged (`null` = keep forever).
 */
export async function applyDataRetention(deps: ApplyDataRetentionDeps): Promise<RetentionOutcome> {
  const document = await deps.settings.get()
  const data = parseDataSettings(extensionGroup(document, 'ext.data'))
  const prunedLogs = await deps.logs.pruneBefore(retentionCutoffIso(data.logRetentionDays, deps.clock))
  const purgedSessions =
    data.archiveRetentionDays === null
      ? 0
      : await deps.sessions.purgeArchivedBefore(retentionCutoffIso(data.archiveRetentionDays, deps.clock))
  return { prunedLogs, purgedSessions }
}
