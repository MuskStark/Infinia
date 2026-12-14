/// <reference types="node" />

import { appendFileSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import type { Clock, LogEntry, LogFieldValue, LogLevel, Logger, LogRecord } from '@infinia/v2-protocol'

/**
 * Logger adapters (spec S-14 R21/R22/R25/R26). `createStdLogger` is the
 * stderr JSON-lines logger migrated verbatim from the composition root;
 * `createDualLogger` extends it with the S-14 file sink: every record also
 * lands as one JSON object with exactly `ts/level/scope/message` in
 * `<logsDir>/infinia.jsonl`, past the 5 MiB single-generation rotation
 * (R22/E27) and the R25 truncation marker. A failing file sink is reported
 * on stderr and never breaks the caller (R26).
 */

/** Current log file (S-14 R21). */
export const LOG_FILE_NAME = 'infinia.jsonl'
/** Rotated generation kept behind the current file (S-14 R22, one only). */
export const LOG_ROTATED_NAME = 'infinia.jsonl.1'
/** Rotation threshold: 5 MiB (S-14 R22). */
export const LOG_MAX_BYTES = 5 * 1024 * 1024
/** `message` cap before the truncation marker (S-14 R25). */
export const LOG_MESSAGE_MAX_CHARS = 2000
/** Marker appended in-text to truncated messages (S-14 R25, no schema field). */
export const TRUNCATION_SUFFIX = ' …(truncated)'

/**
 * Stderr JSON-lines `Logger` (plan §2.1). One record per line with the
 * logger's own fields merged under the record's; `child()` shares the sink
 * semantics by merging its fields over the parent's on every record.
 */
export function createStdLogger(fields: Record<string, LogFieldValue> = {}): Logger {
  const write = (level: LogRecord['level'], message: string, extra?: Record<string, LogFieldValue>): void => {
    const record: LogRecord = { level, message, fields: { ...fields, ...extra } }
    process.stderr.write(`${JSON.stringify(record)}\n`)
  }
  return {
    debug: (message, extra) => write('debug', message, extra),
    info: (message, extra) => write('info', message, extra),
    warn: (message, extra) => write('warn', message, extra),
    error: (message, extra) => write('error', message, extra),
    child: (childFields) => createStdLogger({ ...fields, ...childFields }),
  }
}

export interface DualLoggerOptions {
  /** Directory holding `infinia.jsonl` (typically `<dataDir>/logs`, R21). */
  logsDir: string
  /** Time source for the `ts` field; the system clock by default. */
  clock?: Clock
  /** stderr sink override (tests); `process.stderr.write` by default. */
  stderr?: ((line: string) => void) | undefined
  /** Rotation threshold in bytes (tests); 5 MiB by default (R22). */
  maxBytes?: number | undefined
}

interface DualLoggerState {
  options: DualLoggerOptions
  fields: Record<string, LogFieldValue>
}

function truncate(message: string): string {
  return message.length > LOG_MESSAGE_MAX_CHARS
    ? message.slice(0, LOG_MESSAGE_MAX_CHARS) + TRUNCATION_SUFFIX
    : message
}

/** Rotates before the next append once the current file crossed the cap (R22). */
function rotateIfNeeded(state: DualLoggerState): void {
  const { logsDir, maxBytes } = state.options
  const current = join(logsDir, LOG_FILE_NAME)
  let size = 0
  try {
    size = statSync(current).size
  } catch {
    return // no current file yet — nothing to rotate
  }
  if (size <= (maxBytes ?? LOG_MAX_BYTES)) return
  const rotated = join(logsDir, LOG_ROTATED_NAME)
  try {
    unlinkSync(rotated) // keep exactly one generation (R22/E27)
  } catch {
    // absent .1 is fine
  }
  renameSync(current, rotated)
}

/** Appends one LogEntry line; any failure is reported, never thrown (R26). */
function appendEntry(state: DualLoggerState, entry: LogEntry): void {
  try {
    rotateIfNeeded(state)
    appendFileSync(join(state.options.logsDir, LOG_FILE_NAME), `${JSON.stringify(entry)}\n`, 'utf8')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    report(state, `dual-logger: log write failed: ${message}`)
  }
}

function report(state: DualLoggerState, line: string): void {
  const stderr = state.options.stderr ?? ((text: string) => process.stderr.write(text))
  stderr(`${line}\n`)
}

/**
 * Dual-write logger (S-14 R21): the migrated stderr behaviour plus the
 * JSONL file sink with rotation (R22) and truncation (R25). The `scope`
 * field of a stored entry is the string `scope` of the merged logger
 * fields (`''` when absent); every other field stays stderr-only because
 * `LogEntry` carries exactly `ts/level/scope/message`.
 */
export function createDualLogger(options: DualLoggerOptions, fields: Record<string, LogFieldValue> = {}): Logger {
  mkdirSync(options.logsDir, { recursive: true })
  const state: DualLoggerState = { options, fields }
  const write = (level: LogLevel, message: string, extra?: Record<string, LogFieldValue>): void => {
    const merged = { ...fields, ...extra }
    const stored = truncate(message)
    const record: LogRecord = { level, message: stored, fields: merged }
    report(state, JSON.stringify(record))
    const scope = typeof merged.scope === 'string' ? merged.scope : ''
    const now = options.clock !== undefined ? options.clock.now() : Date.now()
    appendEntry(state, { ts: new Date(now).toISOString(), level, scope, message: stored })
  }
  return {
    debug: (message, extra) => write('debug', message, extra),
    info: (message, extra) => write('info', message, extra),
    warn: (message, extra) => write('warn', message, extra),
    error: (message, extra) => write('error', message, extra),
    child: (childFields) => createDualLogger(options, { ...fields, ...childFields }),
  }
}
