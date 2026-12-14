import { UsageService } from '@infinia/v2-agent'
import type { UpdateBridge } from '@infinia/v2-agent'
import type { Clock, Logger, StorePort } from '@infinia/v2-protocol'

import { wireLogsUpdates } from './logs-updates.js'
import type { LogsUpdatesWired } from './logs-updates.js'
import { wireUpdateCheck } from './update-check.js'

/**
 * The R2.11b updates/usage block of the composition root: the dual-write
 * logger + `/logs`/`/updates` services, the S-20 R18 automatic update checks
 * and the 收尾卡 item 1 token-usage aggregator — all over the shared store
 * and clock, in the same construction order `compose.ts` used before the
 * split (behaviour-preserving move).
 */

export interface UpdatesWiring {
  dataDir: string
  clock: Clock
  version: string
  /** Desktop update bridge (S-14 R27); absent degrades to idle (R28). */
  bridge: UpdateBridge | undefined
  store: StorePort
}

export interface WiredUpdates {
  /** The shared dual-write logger (R2.11b): stderr + JSONL streams. */
  logger: Logger
  listings: LogsUpdatesWired['listings']
  updates: LogsUpdatesWired['updates']
  /** Automatic update check scheduler (S-20 R18); nothing with no bridge. */
  updateChecks: ReturnType<typeof wireUpdateCheck>
  /** Token usage behind `GET /api/v1/usage` (收尾卡 item 1). */
  usage: UsageService
  /** The file log source — the retention prunes through it (R41). */
  logSource: LogsUpdatesWired['logSource']
}

export function wireUpdatesAndUsage(wiring: UpdatesWiring): WiredUpdates {
  // R2.11b (S-14): dual-write logger + /logs//updates; bridge falls back to
  // the desktop control pipe (S-20), else degrades to constant idle (R28).
  const { logger, listings, updates, logSource } = wireLogsUpdates(wiring.dataDir, wiring.clock, wiring.version, wiring.bridge)
  // 收尾卡 item 2 (S-20 R18): automatic update checks — one first check 30 s
  // after startup, then one every 6 hours, through the shared clock; with no
  // bridge (browser, plain `infinia serve`) nothing is scheduled (S-14 R28).
  const updateChecks = wireUpdateCheck({
    updates,
    clock: wiring.clock,
    ...(wiring.bridge === undefined ? {} : { bridge: wiring.bridge }),
  })
  // Usage aggregation (收尾卡 item 1, S-15「系统」GET /api/v1/usage): folds
  // per-day / per-model token usage out of the shared session-log store; the
  // incremental cache rides the same StorePort as everything else.
  const usage = new UsageService({ store: wiring.store })
  return { logger, listings, updates, updateChecks, usage, logSource }
}
