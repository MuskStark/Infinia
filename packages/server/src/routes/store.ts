import type { CatalogFetcher, PluginStoreService, StoreConfigSource } from '@infinia/v2-agent'
import {
  InstallBodySchema,
  LocalInstallBodySchema,
  PackageIdSchema,
  PackageVersionStringSchema,
} from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { ApiError } from '../errors.js'
import { firstIssuePath, invalidBody, invalidBodyField, invalidQuery } from './helpers.js'

/**
 * Local store routes (specs/store S-12 接口表「本地宿主」, card R10.17): the
 * catalog read trio refreshes through `ensureFresh` first (R6/R7 — with an
 * old snapshot a failed fetch keeps serving it stale, without one the coded
 * error becomes 502), installs follow the R9 two-step contract (202 preview /
 * 201 record) and the config pair is a thin pass-through of the shared
 * account+store configuration source. `StoreError` / `PackageError`s are
 * rethrown as the host's `ApiError`: the `code` picks the status in the
 * protocol error table and `reason` / `path` ride the envelope's `details`.
 */

/** What the store domain needs from the agent services (S-12 本地宿主 table). */
export interface StoreRouteDeps {
  /** Signed-catalog reads; `ensureFresh` gates every catalog-reading route. */
  catalog: Pick<CatalogFetcher, 'ensureFresh' | 'page' | 'entry' | 'forceFetch'>
  /** Install ledger operations (R9/R13: two-step install, uninstall, check). */
  store: Pick<PluginStoreService, 'install' | 'installLocal' | 'uninstall' | 'installed' | 'check'>
  /** The configuration account and store share (specs/store R1). */
  config: Pick<StoreConfigSource, 'get' | 'patch'>
}

/** `?query=&kind=&cursor=&limit=` (S-12: kind filters, limit is 1–200). */
const CatalogQueryStringSchema = z.object({
  query: z.string().optional(),
  kind: z.enum(['mcp', 'skill']).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
})

/** Install path parameters: a package id and `latest` or a SemVer version. */
const InstallParamsSchema = z.strictObject({
  id: PackageIdSchema,
  version: z.union([z.literal('latest'), PackageVersionStringSchema]),
})

interface CodedCarrier {
  code?: unknown
  message?: unknown
  reason?: unknown
  path?: unknown
}

/**
 * Rethrows a coded domain error (`StoreError` / `PackageError`) as the host's
 * `ApiError`: the `code` passes through, `reason` / `path` become the
 * envelope's `details`, and the status comes from the protocol error table
 * inside the global handler. Anything without a string `code` passes
 * unchanged so unexpected failures keep the host's own INTERNAL handling.
 */
function rethrowCoded(error: unknown): unknown {
  if (error instanceof ApiError) return error
  const carrier = error as CodedCarrier
  if (typeof carrier.code !== 'string' || carrier.code === '') return error
  const details: { reason?: string; path?: string } = {}
  if (typeof carrier.reason === 'string') details.reason = carrier.reason
  if (typeof carrier.path === 'string') details.path = carrier.path
  const message =
    error instanceof Error && error.message !== '' ? error.message : `store request failed: ${carrier.code}`
  return new ApiError({
    code: carrier.code,
    message,
    ...(details.reason === undefined && details.path === undefined ? {} : { details }),
  })
}

/** Runs a service call, translating coded domain errors into `ApiError`s. */
async function translated<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw rethrowCoded(error)
  }
}

function paramsOf(request: { params: unknown }): Record<string, string> {
  return request.params as Record<string, string>
}

export function registerStoreRoutes(app: FastifyInstance, deps: StoreRouteDeps): void {
  // GET /api/v1/store/catalog — refresh when due (R6), validate the query
  // string, then serve the verified snapshot (R7: stale snapshot still 200).
  app.get('/api/v1/store/catalog', async (request) =>
    translated(async () => {
      await deps.catalog.ensureFresh()
      const parsed = CatalogQueryStringSchema.safeParse(request.query)
      if (!parsed.success) throw invalidQuery(firstIssuePath(parsed.error))
      const { query, kind } = parsed.data
      return deps.catalog.page({
        ...(query === undefined ? {} : { query }),
        ...(kind === undefined ? {} : { kind }),
      })
    }),
  )

  // GET /api/v1/store/packages/:id — one entry after the refresh prelude;
  // unknown ids surface PACKAGE_NOT_FOUND (404) from the fetcher.
  app.get('/api/v1/store/packages/:id', async (request) =>
    translated(async () => {
      await deps.catalog.ensureFresh()
      return deps.catalog.entry(paramsOf(request).id ?? '')
    }),
  )

  // POST /api/v1/store/refresh — unconditional fetch (R6 exempt); any failure
  // is a coded upstream one (502).
  app.post('/api/v1/store/refresh', async () =>
    translated(async () => {
      const { fetchedAt } = await deps.catalog.forceFetch()
      return { fetchedAt, stale: false }
    }),
  )

  // POST /api/v1/store/packages/:id/versions/:version/install — R9 two-step:
  // 202 InstallPreview without `confirm`, 201 InstalledRecord with it. The
  // path parameters are validated before the body (400 INVALID_BODY with the
  // offending field); the download + inspection happen inside the service.
  app.post('/api/v1/store/packages/:id/versions/:version/install', async (request, reply) =>
    translated(async () => {
      const params = InstallParamsSchema.safeParse(request.params)
      if (!params.success) {
        throw invalidBodyField(firstIssuePath(params.error), 'install path parameters failed validation')
      }
      const body = InstallBodySchema.safeParse(request.body ?? {})
      if (!body.success) throw invalidBody(body.error)
      const result = await deps.store.install(params.data.id, params.data.version, body.data)
      if (result.kind === 'preview') return reply.code(202).send(result.preview)
      return reply.code(201).send(result.record)
    }),
  )

  // DELETE /api/v1/store/packages/:id — 204; only ledgered packages
  // uninstall, unknown ids surface PACKAGE_NOT_FOUND (R13/E12).
  app.delete('/api/v1/store/packages/:id', async (request, reply) =>
    translated(async () => {
      await deps.store.uninstall(paramsOf(request).id ?? '')
      return reply.code(204).send()
    }),
  )

  // GET /api/v1/store/installed — the ledger as a single page.
  app.get('/api/v1/store/installed', async () => translated(() => deps.store.installed()))

  // POST /api/v1/store/check — the R11 update check over a fresh catalog.
  app.post('/api/v1/store/check', async () =>
    translated(async () => {
      await deps.catalog.ensureFresh()
      return deps.store.check()
    }),
  )

  // POST /api/v1/store/local — the local `.ipk` two-step (R9/E13): the body
  // schema rejects missing or relative paths (400 INVALID_BODY at `path`).
  app.post('/api/v1/store/local', async (request, reply) =>
    translated(async () => {
      const body = LocalInstallBodySchema.safeParse(request.body ?? {})
      if (!body.success) throw invalidBody(body.error)
      const result = await deps.store.installLocal(body.data)
      if (result.kind === 'preview') return reply.code(202).send(result.preview)
      return reply.code(201).send(result.record)
    }),
  )

  // GET /api/v1/store/config — the stored user configuration (empty strings
  // mean "official default" at resolve time, R1).
  app.get('/api/v1/store/config', async () => translated(() => deps.config.get()))

  // PATCH /api/v1/store/config — validation lives in the config source, whose
  // StoreError('INVALID_BODY', …, path) becomes 400 with `details.path` (E7).
  app.patch('/api/v1/store/config', async (request) =>
    translated(async () => deps.config.patch(request.body)),
  )
}
