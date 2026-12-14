import { join } from 'node:path'

import { createDualLogger, createFileLogSource } from '@infinia/v2-adapters'
import { LogService, UpdateService } from '@infinia/v2-agent'
import type { Clock, Logger } from '@infinia/v2-protocol'
import type { LogSource, UpdateBridge } from '@infinia/v2-agent'

/**
 * Logs & updates wiring for the composition root (card R2.11b, S-14). The
 * dual-write logger is the one `Logger` the whole host shares: every record
 * lands on stderr AND in `<dataDir>/logs/infinia.jsonl` (R21), past the
 * 5 MiB single-generation rotation (R22) and the 2000-char truncation
 * marker (R25). The listing service reads that same file back for
 * `GET /logs` through the adapters' `LogSource`; the update service
 * delegates to the desktop bridge when the shell provides one and degrades
 * to constant idle otherwise (R27/R28). The source is also returned so the
 * data-domain retention (specs/settings R41) can prune through its
 * `pruneBefore`.
 */

export interface LogsUpdatesWired {
  /** The shared dual-write logger (stderr + `<dataDir>/logs/infinia.jsonl`). */
  logger: Logger
  /** The log listing service behind `GET /logs` (R23–R26). */
  listings: LogService
  /** The update service behind `GET /updates` and `POST /updates/install`. */
  updates: UpdateService
  /** The file log source (retention prunes through `pruneBefore`, R41). */
  logSource: LogSource
}

export function wireLogsUpdates(
  dataDir: string,
  clock: Clock,
  currentVersion: string,
  bridge: UpdateBridge | undefined,
): LogsUpdatesWired {
  const logsDir = join(dataDir, 'logs')
  const logger = createDualLogger({ logsDir, clock })
  const logSource = createFileLogSource({ logsDir })
  return {
    logger,
    listings: new LogService({ source: logSource }),
    updates: new UpdateService({ clock, currentVersion, ...(bridge === undefined ? {} : { bridge }) }),
    logSource,
  }
}
