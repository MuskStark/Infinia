/// <reference types="node" />

import { z } from 'zod'

import {
  ApprovalFormSchema,
  ApprovalKindSchema,
  ApprovalOptionSchema,
  DecisionSchema,
  ResolvedBySchema,
} from '../events.js'
import type { LogLevel } from '../http/system.js'

/**
 * Small injectable ports shared by the agent core (plan §3.4, §2.3 rule 1):
 * permission negotiation, time and logging. No I/O here — adapters provide
 * the implementations at the composition root.
 */

/** Mirrors the §3.3 `approval.requested` payload exactly. */
export const ApprovalRequestSchema = z.strictObject({
  approvalId: z.string(),
  callId: z.string(),
  title: z.string(),
  /** Present only for command-execution approvals. */
  command: z.string().optional(),
  /** S-07 R17〔2026-12-03 补〕: absent reads as `tool` (MCP sampling/form). */
  kind: ApprovalKindSchema.optional(),
  /** S-07 R16〔2026-12-03 补〕: `kind:"form"` only, carried verbatim. */
  form: ApprovalFormSchema.optional(),
  /**
   * 〔2026-12-10 · S-07 R28〕the App-initiated call's arguments; present only
   * for `kind:"app"`.
   */
  input: z.unknown().optional(),
  reason: z.string(),
  options: z.array(ApprovalOptionSchema),
})
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>

export interface ApprovalRequestOptions {
  /** Fail-closed deadline; the broker resolves `{deny, by:'timeout'}` at it. */
  timeoutMs: number
  /** Aborting cancels the wait with `{deny, by:'cancel'}` (§3.4). */
  signal?: AbortSignal
}

/** The awaited decision plus how it was reached; deny is always fail-closed. */
export const ApprovalResolutionSchema = z.strictObject({
  decision: DecisionSchema,
  by: ResolvedBySchema,
  /**
   * S-07 R16〔2026-12-03 补〕: the elicitation form values the HTTP resolve
   * body delivered, passed through the broker to the waiting handler. Only
   * meaningful for `kind:"form"` approvals; absent otherwise.
   */
  form: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})
export type ApprovalResolution = z.infer<typeof ApprovalResolutionSchema>

/**
 * Async permission negotiation (plan §3.4, R1.3 broker). Implementations
 * surface the request to a human (or policy engine) and resolve with the
 * decision. Fail-closed contract: timeout resolves
 * `{ decision: 'deny', by: 'timeout' }`, an aborted signal resolves
 * `{ decision: 'deny', by: 'cancel' }` — neither throws.
 */
export interface PermissionBroker {
  requestApproval(
    request: ApprovalRequest,
    options: ApprovalRequestOptions,
  ): Promise<ApprovalResolution>
}

/** Handle returned by the injectable `setTimeout`; cancel is idempotent. */
export interface ClockTimer {
  cancel(): void
}

/**
 * Injectable time (used by turn walls, broker deadlines, backoff). `now()` is
 * epoch milliseconds; `setTimeout`/`clearTimeout` mirror the globals so tests
 * can substitute a manually advanced clock.
 */
export interface Clock {
  now(): number
  setTimeout(handler: () => void, ms: number): ClockTimer
  clearTimeout(timer: ClockTimer): void
}

/** Structured log field values; nested values must be pre-stringified. */
export type LogFieldValue = string | number | boolean | null

/** One structured log record. */
export interface LogRecord {
  level: LogLevel
  message: string
  fields: Record<string, LogFieldValue>
}

/**
 * Leveled logger with structured fields (plan §2.1). `child` derives a logger
 * whose fields are merged over the parent's on every record.
 */
export interface Logger {
  debug(message: string, fields?: Record<string, LogFieldValue>): void
  info(message: string, fields?: Record<string, LogFieldValue>): void
  warn(message: string, fields?: Record<string, LogFieldValue>): void
  error(message: string, fields?: Record<string, LogFieldValue>): void
  child(fields: Record<string, LogFieldValue>): Logger
}
