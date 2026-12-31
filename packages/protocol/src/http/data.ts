import { z } from 'zod'

import { JsonValueSchema } from './workflow.js'

/**
 * Data-domain route resources (specs/http 路由表「数据」rows, 2026-12-13 补 ·
 * 数据设置接线卡; semantics specs/settings R41): the app-data export document,
 * the backup-target status and the small result shapes the /api/v1/data/*
 * routes answer with. Secrets never ride any of these — a target surfaces
 * `hasSecret` only (RULES R23 policy).
 */

/**
 * The KV configuration export behind `GET /api/v1/data/export`. 〔2026-12-29
 * 补 · 安全审查〕the document carries neither secret-prefixed keys
 * (`providers/secret/`, `data/secret/`) nor write-only record values — webhook
 * triggers export through the route projection (no `secret`), provider and
 * MCP-server records export without their `headers` values (RULES R53).
 */
export const DataExportSchema = z.strictObject({
  format: z.literal('infinia-data-export'),
  version: z.literal(1),
  exportedAt: z.string(),
  keys: z.record(z.string(), JsonValueSchema),
})
export type DataExport = z.output<typeof DataExportSchema>

/**
 * `POST /api/v1/data/import` body〔2026-12-29 补 · 安全审查〕. The
 * authority-bearing namespaces (`providers/item/`, `mcp/servers/item/`,
 * `webhooks/item/`) replace records that steer upstream traffic or sign
 * accepted webhook deliveries, so they apply only with the explicit
 * `allowAuthorityChanges` opt-in — absent reads as `false` (RULES R53).
 */
export const ImportBodySchema = z.strictObject({
  data: DataExportSchema,
  mode: z.enum(['merge', 'replace']),
  allowAuthorityChanges: z.boolean().optional(),
})
export type ImportBody = z.output<typeof ImportBodySchema>

/** Backup target names (specs/http TargetStatus.target). */
export const DataTargets = ['webdav', 'nutstore'] as const
export type DataTarget = (typeof DataTargets)[number]

/** One row of `GET /api/v1/data/targets`; the secret value is never included. */
export const TargetStatusSchema = z.strictObject({
  target: z.enum(DataTargets),
  configured: z.boolean(),
  hasSecret: z.boolean(),
})
export type TargetStatus = z.output<typeof TargetStatusSchema>

export const TargetListSchema = z.strictObject({ items: z.array(TargetStatusSchema) })
export type TargetList = z.output<typeof TargetListSchema>

/** `POST /api/v1/data/targets/:target/test` — reuse of the provider shape. */
export const TargetTestResultSchema = z.strictObject({
  ok: z.boolean(),
  error: z.string().optional(),
})
export type TargetTestResult = z.output<typeof TargetTestResultSchema>

/** `POST /api/v1/data/backup` response. */
export const BackupResultSchema = z.strictObject({
  file: z.string(),
  bytes: z.number(),
  /** Present on the browser branch (no `directory` given): the zip itself. */
  dataBase64: z.string().optional(),
})
export type BackupResult = z.output<typeof BackupResultSchema>

/** `POST /api/v1/data/restore` — the archive is staged, applied at next boot. */
export const RestoreResultSchema = z.strictObject({ staged: z.literal(true) })
export type RestoreResult = z.output<typeof RestoreResultSchema>

/** `POST /api/v1/data/export/markdown` — one branch of the two per request. */
export const MarkdownExportResultSchema = z.strictObject({
  /** The directory branch: how many files were written (and where). */
  directory: z.string().optional(),
  written: z.number().optional(),
  /** The browser branch: every session in one combined document. */
  markdown: z.string().optional(),
})
export type MarkdownExportResult = z.output<typeof MarkdownExportResultSchema>

/** Small success envelopes of the maintenance routes. */
export const CacheClearResultSchema = z.strictObject({ cleared: z.literal(true) })
export type CacheClearResult = z.output<typeof CacheClearResultSchema>
export const ResetResultSchema = z.strictObject({ reset: z.literal(true) })
export type ResetResult = z.output<typeof ResetResultSchema>
export const ArchivePurgeResultSchema = z.strictObject({ purged: z.number() })
export type ArchivePurgeResult = z.output<typeof ArchivePurgeResultSchema>
export const ImportResultSchema = z.strictObject({ imported: z.number() })
export type ImportResult = z.output<typeof ImportResultSchema>

/** `GET /api/v1/data/directory` (specs/settings R42). */
export const DataDirectoryStateSchema = z.strictObject({
  /** The directory the data moves to at the next boot; `null` = none. */
  pending: z.string().nullable(),
  /** Why the last move failed; `null` = none on record. */
  error: z.string().nullable(),
})
export type DataDirectoryState = z.output<typeof DataDirectoryStateSchema>

/** `POST /api/v1/data/directory` response. */
export const DataDirectoryMoveResultSchema = z.strictObject({ restartRequired: z.literal(true) })
export type DataDirectoryMoveResult = z.output<typeof DataDirectoryMoveResultSchema>

/** `PUT /api/v1/data/targets/:target/secret` body — write-only (R23 policy). */
export const TargetSecretBodySchema = z.strictObject({ secret: z.string().min(1) })
export type TargetSecretBody = z.output<typeof TargetSecretBodySchema>
