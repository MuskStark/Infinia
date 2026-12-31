import { z } from 'zod'

import { ListEnvelopeSchema, type ListEnvelope } from './common.js'

/**
 * System resources (S-15 资源字段表「Notification / LogEntry / UpdateStatus」)
 * plus the startup domain (health, setup status).
 */

export const NotificationLevels = ['info', 'success', 'warning', 'error', 'question'] as const
export const NotificationLevelSchema = z.enum(NotificationLevels)
export type NotificationLevel = (typeof NotificationLevels)[number]

/**
 * The automatic producer that raised a notification (S-14 R13's two
 * producers plus informational service notices; 〔2026-12-03 收尾卡〕;
 * 〔2026-12-13 补 · specs/settings R40〕 `usage` = the daily-budget threshold
 * reminder produced by the composition root's usage monitor).
 * Optional on the wire: rows created before the field existed omit it and
 * consumers fall back to classifying by the producer's title.
 */
export const NotificationKinds = ['approval', 'runFailed', 'info', 'usage'] as const
export const NotificationKindSchema = z.enum(NotificationKinds)
export type NotificationKind = (typeof NotificationKinds)[number]

export const NotificationSchema = z.strictObject({
  id: z.string(),
  /** `question` carries a pending question (R14). */
  level: NotificationLevelSchema,
  /** The producing domain when known; absent on legacy rows. */
  kind: NotificationKindSchema.optional(),
  /** The question text itself when `level` is `question`. */
  title: z.string(),
  body: z.string().optional(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().optional(),
})
export type Notification = z.infer<typeof NotificationSchema>

/** GET /notifications — `{ items: Notification[], nextCursor }`. */
export const NotificationListSchema = ListEnvelopeSchema(NotificationSchema)
export type NotificationList = ListEnvelope<Notification>

/** POST /notifications/read body — omitting `ids` marks everything read (R26). */
export const MarkNotificationsReadBodySchema = z.strictObject({
  ids: z.array(z.string()).optional(),
})
export type MarkNotificationsReadBody = z.infer<typeof MarkNotificationsReadBodySchema>

export const LogLevels = ['debug', 'info', 'warn', 'error'] as const
export const LogLevelSchema = z.enum(LogLevels)
export type LogLevel = (typeof LogLevels)[number]

export const LogEntrySchema = z.strictObject({
  ts: z.iso.datetime(),
  level: LogLevelSchema,
  scope: z.string(),
  message: z.string(),
})
export type LogEntry = z.infer<typeof LogEntrySchema>

/** GET /logs — `{ items: LogEntry[], nextCursor }`. */
export const LogListSchema = ListEnvelopeSchema(LogEntrySchema)
export type LogList = ListEnvelope<LogEntry>

/**
 * Update state machine: idle → downloading → ready/failed (S-14).
 * 〔2026-12-13 补 · 发布卡〕 `available` is a desktop-only projection: a newer
 * version exists but this build cannot auto-install it (unsigned build or an
 * unsigned update artifact on macOS), so the UI offers a manual download
 * instead (`downloadUrl`/`notes`). The host-side machine (S-14) never
 * produces it.
 */
export const UpdateStates = ['idle', 'checking', 'downloading', 'available', 'ready', 'failed'] as const
export const UpdateStateSchema = z.enum(UpdateStates)
export type UpdateState = (typeof UpdateStates)[number]

export const UpdateStatusSchema = z.strictObject({
  currentVersion: z.string(),
  latestVersion: z.string().optional(),
  status: UpdateStateSchema,
  /** 0–100, present while downloading. */
  progress: z.number().min(0).max(100).optional(),
  /** 〔2026-12-13 补〕Release notes text; present only on `available`. */
  notes: z.string().optional(),
  /** 〔2026-12-13 补〕Manual download URL; present only on `available`. */
  downloadUrl: z.string().optional(),
})
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>

/** GET /health — no Authorization header (R1); S-15 example E1. */
export const HealthSchema = z.strictObject({
  status: z.literal('ok'),
  version: z.string(),
  /**
   * 〔2026-12-30 补 · 安全审查〕specs/http R54: present only when the process
   * was started with a desktop launch nonce — the HMAC proof the desktop
   * shell uses to tell its own child from any other process on the port.
   */
  launchProof: z.string().regex(/^[0-9a-f]{64}$/).optional(),
})
export type Health = z.infer<typeof HealthSchema>

/** GET /setup/status. */
export const SetupStatusSchema = z.strictObject({
  needsSetup: z.boolean(),
})
export type SetupStatus = z.infer<typeof SetupStatusSchema>
