import {
  ImportBodySchema,
  TargetSecretBodySchema,
  type DataDirectoryState,
  type DataSettings,
  type TargetStatus,
} from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { ApiError } from '../errors.js'
import { codedToApiError } from './settings.js'

/**
 * Data-domain routes (specs/http 路由表「数据」rows, 2026-12-13 补 · 数据设置
 * 接线卡; semantics specs/settings R41, specs/web R92/R94 修订): local
 * backup/restore, the KV export/import, cache clear, factory reset, the
 * markdown exports, the archive purge and the WebDAV/坚果云 backup targets.
 * The layer is thin — validation + coded error mapping; every behaviour lives
 * in the injected services (agent core, adapters provide the I/O). Target
 * secrets are write-only (RULES R23 policy): PUT stores, DELETE removes, and
 * no response ever carries a secret value. The import body's
 * `allowAuthorityChanges` opt-in rides through to the service (RULES R53
 * 〔2026-12-29 补 · 安全审查〕).
 */

/** The body of `POST /api/v1/data/backup` (directory = desktop branch). */
const BackupBodySchema = z.strictObject({ directory: z.string().min(1).optional() })

/** The body of `POST /api/v1/data/restore` — a path or uploaded bytes. */
const RestoreBodySchema = z.strictObject({
  file: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  dataBase64: z.string().min(1).optional(),
})

/** The body of `POST /api/v1/data/directory`. */
const DirectoryBodySchema = z.strictObject({ directory: z.string().min(1) })

/** The body of `POST /api/v1/data/export/markdown`. */
const MarkdownExportBodySchema = z.strictObject({ directory: z.string().min(1).optional() })

export interface DataRouteDeps {
  /** The parsed `ext.data` group (the lean-backup flag is read per call). */
  dataSettings(): Promise<DataSettings>
  /** The maintenance service (agent core over injected ports). */
  backup: {
    backupToDirectory(directory: string, lean: boolean): Promise<{ file: string; bytes: number }>
    packDataDir(lean: boolean): Promise<{ file: string; bytes: Uint8Array }>
    restoreFromFile(file: string): Promise<void>
    stageArchive(bytes: Uint8Array): Promise<void>
    exportDocument(): Promise<unknown>
    importDocument(data: unknown, mode: 'merge' | 'replace', allowAuthorityChanges: boolean): Promise<{ imported: number }>
    clearCache(): Promise<void>
    reset(): Promise<void>
    exportMarkdownToDirectory(directory: string): Promise<{ files: string[] }>
    combinedMarkdown(): Promise<string>
  }
  /** The backup-target service (WebDAV/坚果云; secrets stay write-only). */
  sync: {
    listTargets(): Promise<TargetStatus[]>
    setSecret(target: string, secret: string): Promise<void>
    clearSecret(target: string): Promise<void>
    test(target: string): Promise<{ ok: boolean; error?: string }>
    backupTo(target: string): Promise<{ file: string }>
    restoreFrom(target: string, stage: (bytes: Uint8Array) => Promise<void>): Promise<void>
  }
  /** 清空归档 (specs/web R94 修订). */
  purgeArchived(): Promise<number>
  /** Changing the data directory (specs/settings R42): applied at the next boot. */
  directory: {
    state(): Promise<DataDirectoryState>
    request(directory: string): Promise<{ restartRequired: true }>
  }
}

function bodyOf(request: FastifyRequest): unknown {
  return request.body ?? {}
}

function parseBody<T>(request: FastifyRequest, schema: z.ZodType<T>, field = 'body'): T {
  const parsed = schema.safeParse(bodyOf(request))
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const path = first === undefined ? field : [field, ...first.path.map((segment) => String(segment))].join('.')
    throw new ApiError({ code: 'INVALID_BODY', message: `invalid ${field} in the request body`, details: { path } })
  }
  return parsed.data
}

export function registerDataRoutes(app: FastifyInstance, deps: DataRouteDeps): void {
  // GET /api/v1/data/directory — a pending move and the last move's error.
  app.get('/api/v1/data/directory', async () => deps.directory.state())

  // POST /api/v1/data/directory — record the move; it runs at the next boot.
  app.post('/api/v1/data/directory', async (request) => {
    const body = parseBody(request, DirectoryBodySchema, 'body')
    try {
      return await deps.directory.request(body.directory)
    } catch (error) {
      throw codedToApiError(error)
    }
  })

  // GET /api/v1/data/export — the KV configuration document (no secret keys).
  app.get('/api/v1/data/export', async () => deps.backup.exportDocument())

  // POST /api/v1/data/import — merge or replace from an export document; the
  // authority opt-in rides through (RULES R53〔2026-12-29 补 · 安全审查〕).
  app.post('/api/v1/data/import', async (request) => {
    const body = parseBody(request, ImportBodySchema, 'body')
    try {
      return await deps.backup.importDocument(body.data, body.mode, body.allowAuthorityChanges === true)
    } catch (error) {
      throw codedToApiError(error)
    }
  })

  // POST /api/v1/data/backup — pack the data directory; desktop writes the
  // zip into the chosen directory, the browser branch returns base64 bytes.
  app.post('/api/v1/data/backup', async (request) => {
    const body = parseBody(request, BackupBodySchema, 'body')
    const lean = (await deps.dataSettings()).leanBackup
    try {
      if (body.directory !== undefined) {
        const written = await deps.backup.backupToDirectory(body.directory, lean)
        return { file: written.file, bytes: written.bytes }
      }
      const packed = await deps.backup.packDataDir(lean)
      return {
        file: packed.file,
        bytes: packed.bytes.byteLength,
        dataBase64: Buffer.from(packed.bytes).toString('base64'),
      }
    } catch (error) {
      throw codedToApiError(error)
    }
  })

  // POST /api/v1/data/restore — stage a backup; the boot applies it (R41).
  app.post('/api/v1/data/restore', async (request) => {
    const body = parseBody(request, RestoreBodySchema, 'body')
    if (body.file !== undefined) {
      try {
        await deps.backup.restoreFromFile(body.file)
      } catch (error) {
        throw codedToApiError(error)
      }
      return { staged: true as const }
    }
    if (body.dataBase64 === undefined || body.name === undefined) {
      throw new ApiError({
        code: 'INVALID_BODY',
        message: 'restore needs either a file path or an uploaded name + dataBase64',
        details: { path: 'file' },
      })
    }
    const bytes = Buffer.from(body.dataBase64, 'base64')
    if (bytes.byteLength === 0) {
      throw new ApiError({ code: 'INVALID_BODY', message: 'dataBase64 is not valid base64', details: { path: 'dataBase64' } })
    }
    try {
      await deps.backup.stageArchive(new Uint8Array(bytes))
    } catch (error) {
      throw codedToApiError(error)
    }
    return { staged: true as const }
  })

  // POST /api/v1/data/export/markdown — per-session files (desktop) or one
  // combined document (browser).
  app.post('/api/v1/data/export/markdown', async (request) => {
    const body = parseBody(request, MarkdownExportBodySchema, 'body')
    if (body.directory === undefined) {
      return { markdown: await deps.backup.combinedMarkdown() }
    }
    const written = await deps.backup.exportMarkdownToDirectory(body.directory)
    return { directory: body.directory, written: written.files.length }
  })

  // POST /api/v1/data/cache/clear — drop the usage fold cache.
  app.post('/api/v1/data/cache/clear', async () => {
    await deps.backup.clearCache()
    return { cleared: true as const }
  })

  // POST /api/v1/data/reset — the factory reset (sessions + KV).
  app.post('/api/v1/data/reset', async () => {
    await deps.backup.reset()
    return { reset: true as const }
  })

  // POST /api/v1/data/archive/purge — 清空归档.
  app.post('/api/v1/data/archive/purge', async () => ({ purged: await deps.purgeArchived() }))

  // GET /api/v1/data/targets — config/secret presence per target.
  app.get('/api/v1/data/targets', async () => ({ items: await deps.sync.listTargets() }))

  // POST /api/v1/data/targets/:target/test — connectivity probe.
  app.post('/api/v1/data/targets/:target/test', async (request) => {
    const { target } = request.params as { target: string }
    try {
      return await deps.sync.test(target)
    } catch (error) {
      throw codedToApiError(error)
    }
  })

  // POST /api/v1/data/targets/:target/backup — pack + upload.
  app.post('/api/v1/data/targets/:target/backup', async (request) => {
    const { target } = request.params as { target: string }
    try {
      return await deps.sync.backupTo(target)
    } catch (error) {
      throw codedToApiError(error)
    }
  })

  // POST /api/v1/data/targets/:target/restore — download + stage.
  app.post('/api/v1/data/targets/:target/restore', async (request) => {
    const { target } = request.params as { target: string }
    try {
      await deps.sync.restoreFrom(target, (bytes) => deps.backup.stageArchive(bytes))
    } catch (error) {
      throw codedToApiError(error)
    }
    return { staged: true as const }
  })

  // PUT /api/v1/data/targets/:target/secret — write-only (RULES R23 policy).
  app.put('/api/v1/data/targets/:target/secret', async (request, reply) => {
    const { target } = request.params as { target: string }
    const body = parseBody(request, TargetSecretBodySchema, 'body')
    try {
      await deps.sync.setSecret(target, body.secret)
    } catch (error) {
      throw codedToApiError(error)
    }
    reply.code(204)
    return null
  })

  // DELETE /api/v1/data/targets/:target/secret.
  app.delete('/api/v1/data/targets/:target/secret', async (request, reply) => {
    const { target } = request.params as { target: string }
    try {
      await deps.sync.clearSecret(target)
    } catch (error) {
      throw codedToApiError(error)
    }
    reply.code(204)
    return null
  })
}
