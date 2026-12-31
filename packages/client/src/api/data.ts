import { z } from 'zod'
import {
  ArchivePurgeResultSchema,
  BackupResultSchema,
  CacheClearResultSchema,
  DataDirectoryMoveResultSchema,
  DataDirectoryStateSchema,
  DataExportSchema,
  ImportResultSchema,
  MarkdownExportResultSchema,
  ResetResultSchema,
  RestoreResultSchema,
  TargetListSchema,
  TargetTestResultSchema,
  type DataDirectoryMoveResult,
  type DataDirectoryState,
  type DataExport,
} from '@infinia/v2-protocol'

import {
  fetchResource,
  fetchVoid,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Data routes (specs/http 路由表「数据」rows, 2026-12-13 补 · 数据设置接线卡;
 * semantics specs/settings R41): backup/restore, export/import, maintenance,
 * markdown exports, archive purge and the WebDAV/坚果云 targets. Secrets are
 * write-only — the client offers set/clear, never read (RULES R23 policy).
 */

/** `{file}` of a target backup (the fixed archive name). */
const TargetBackupResultSchema = z.strictObject({ file: z.string() })

export function createDataApi(ctx: ApiContext) {
  return {
    /** GET /data/export — the KV configuration document (no secret keys). */
    exportData(options: RequestOptions = {}): Promise<DataExport> {
      return fetchResource(ctx, DataExportSchema, 'GET', '/api/v1/data/export', {}, options.signal)
    },

    /**
     * POST /data/import — merge or replace from an export document.
     * `allowAuthorityChanges`〔2026-12-29 补 · 安全审查, RULES R53〕 opts in to
     * applying provider / MCP-server / webhook records; callers surface that
     * in a confirmation before sending `true`.
     */
    importData(
      body: { data: DataExport; mode: 'merge' | 'replace'; allowAuthorityChanges?: boolean },
      options: RequestOptions = {},
    ): Promise<{ imported: number }> {
      return fetchResource(ctx, ImportResultSchema, 'POST', '/api/v1/data/import', { body }, options.signal)
    },

    /** POST /data/backup — desktop `{directory}`, browser `{}` (base64 zip). */
    backupData(body: { directory?: string }, options: RequestOptions = {}) {
      return fetchResource(ctx, BackupResultSchema, 'POST', '/api/v1/data/backup', { body }, options.signal)
    },

    /** POST /data/restore — a server-side path or uploaded base64 bytes. */
    restoreData(
      body: { file?: string; name?: string; dataBase64?: string },
      options: RequestOptions = {},
    ): Promise<{ staged: true }> {
      return fetchResource(ctx, RestoreResultSchema, 'POST', '/api/v1/data/restore', { body }, options.signal)
    },

    /** POST /data/export/markdown — `{directory}` (desktop) or `{}` (combined). */
    exportMarkdown(body: { directory?: string }, options: RequestOptions = {}) {
      return fetchResource(ctx, MarkdownExportResultSchema, 'POST', '/api/v1/data/export/markdown', { body }, options.signal)
    },

    /** GET /data/directory — a pending move and the last move's error (specs/settings R42). */
    dataDirectory(options: RequestOptions = {}): Promise<DataDirectoryState> {
      return fetchResource(ctx, DataDirectoryStateSchema, 'GET', '/api/v1/data/directory', {}, options.signal)
    },

    /** POST /data/directory — record the move; the next boot applies it. */
    moveDataDirectory(body: { directory: string }, options: RequestOptions = {}): Promise<DataDirectoryMoveResult> {
      return fetchResource(ctx, DataDirectoryMoveResultSchema, 'POST', '/api/v1/data/directory', { body }, options.signal)
    },

    /** POST /data/cache/clear — drops the usage fold cache. */
    clearCache(options: RequestOptions = {}): Promise<{ cleared: true }> {
      return fetchResource(ctx, CacheClearResultSchema, 'POST', '/api/v1/data/cache/clear', {}, options.signal)
    },

    /** POST /data/reset — the factory reset (sessions + KV). */
    resetData(options: RequestOptions = {}): Promise<{ reset: true }> {
      return fetchResource(ctx, ResetResultSchema, 'POST', '/api/v1/data/reset', {}, options.signal)
    },

    /** POST /data/archive/purge — 清空归档. */
    purgeArchived(options: RequestOptions = {}): Promise<{ purged: number }> {
      return fetchResource(ctx, ArchivePurgeResultSchema, 'POST', '/api/v1/data/archive/purge', {}, options.signal)
    },

    /** GET /data/targets — configured/hasSecret per target. */
    listTargets(options: RequestOptions = {}) {
      return fetchResource(ctx, TargetListSchema, 'GET', '/api/v1/data/targets', {}, options.signal)
    },

    /** POST /data/targets/:target/test — connectivity probe. */
    testTarget(target: string, options: RequestOptions = {}) {
      return fetchResource(
        ctx,
        TargetTestResultSchema,
        'POST',
        `/api/v1/data/targets/${encodeURIComponent(target)}/test`,
        {},
        options.signal,
      )
    },

    /** POST /data/targets/:target/backup — pack + upload. */
    backupToTarget(target: string, options: RequestOptions = {}): Promise<{ file: string }> {
      return fetchResource(
        ctx,
        TargetBackupResultSchema,
        'POST',
        `/api/v1/data/targets/${encodeURIComponent(target)}/backup`,
        {},
        options.signal,
      )
    },

    /** POST /data/targets/:target/restore — download + stage. */
    restoreFromTarget(target: string, options: RequestOptions = {}): Promise<{ staged: true }> {
      return fetchResource(
        ctx,
        RestoreResultSchema,
        'POST',
        `/api/v1/data/targets/${encodeURIComponent(target)}/restore`,
        {},
        options.signal,
      )
    },

    /** PUT /data/targets/:target/secret — write-only (never read back). */
    setTargetSecret(target: string, body: { secret: string }, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'PUT',
        `/api/v1/data/targets/${encodeURIComponent(target)}/secret`,
        { body },
        options.signal,
      )
    },

    /** DELETE /data/targets/:target/secret. */
    clearTargetSecret(target: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/data/targets/${encodeURIComponent(target)}/secret`,
        {},
        options.signal,
      )
    },
  }
}

export type DataApi = ReturnType<typeof createDataApi>
