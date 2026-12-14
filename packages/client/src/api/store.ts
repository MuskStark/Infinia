import { z } from 'zod'
import {
  CatalogPageSchema,
  InstallPreviewSchema,
  InstalledListSchema,
  InstalledRecordSchema,
  LocalInspectionSchema,
  StoreConfigSchema,
  StoreEntrySchema,
  UpdateCheckListSchema,
  type CatalogPage,
  type InstallBody,
  type InstallPreview,
  type InstalledList,
  type InstalledRecord,
  type LocalInstallBody,
  type LocalInspection,
  type StoreConfig,
  type StoreEntry,
  type UpdateCheckList,
  type UpdateStoreConfigBody,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchResourceOrPending,
  fetchVoid,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Store routes (specs/store 接口表「本地宿主」, 11 routes). Browsing and
 * installing need no sign-in; the config routes carry the one cloud/settings
 * configuration that account and store share (specs/store R1). The install
 * routes answer two success shapes picked by HTTP status: 202 preview /
 * inspection before the user confirms, 201 the ledger record once confirmed —
 * `fetchResourceOrPending` keeps that discrimination on the status line, and
 * every error (signed, upstream, integrity, conflicts) surfaces as a coded
 * `ApiError` the UI keys its copy on.
 */

/** Query of `GET /store/catalog` (specs/store R15): a substring `query`, an
 * optional `kind` filter and the shared cursor/limit paging. */
export interface StoreCatalogQuery {
  query?: string | undefined
  /** `mcp` = at least one server; `skill` = at least one skill. */
  kind?: 'mcp' | 'skill' | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

/** The 200 body of `POST /store/refresh` — a plain slice, written here rather
 * than added to the protocol. */
const RefreshedSchema = z.strictObject({
  fetchedAt: z.iso.datetime(),
  stale: z.boolean(),
})
type Refreshed = z.infer<typeof RefreshedSchema>

export interface StoreApi {
  /** GET /api/v1/store/catalog → the verified catalog snapshot. */
  catalog(query?: StoreCatalogQuery, options?: RequestOptions): Promise<CatalogPage>
  /** GET /api/v1/store/packages/:id → one entry. */
  entry(packageId: string, options?: RequestOptions): Promise<StoreEntry>
  /** POST /api/v1/store/refresh → re-fetch upstream, answer the fresh slice. */
  refresh(options?: RequestOptions): Promise<Refreshed>
  /** POST …/install: no `confirm` → 202 InstallPreview; `confirm:true` → 201 InstalledRecord. */
  install(
    packageId: string,
    version: string,
    body?: InstallBody,
    options?: RequestOptions,
  ): Promise<InstallPreview | InstalledRecord>
  /** DELETE /api/v1/store/packages/:id → 204. */
  uninstall(packageId: string, options?: RequestOptions): Promise<void>
  /** GET /api/v1/store/installed → the local install ledger. */
  installed(options?: RequestOptions): Promise<InstalledList>
  /** POST /api/v1/store/check → per-package update candidates. */
  check(options?: RequestOptions): Promise<UpdateCheckList>
  /** POST /api/v1/store/local: no `confirm` → 202 LocalInspection; `confirm:true` → 201 InstalledRecord. */
  installLocal(body: LocalInstallBody, options?: RequestOptions): Promise<LocalInspection | InstalledRecord>
  /** GET /api/v1/store/config → the shared cloud/keys/private-net config. */
  getConfig(options?: RequestOptions): Promise<StoreConfig>
  /** PATCH /api/v1/store/config → the merged config. */
  updateConfig(body: UpdateStoreConfigBody, options?: RequestOptions): Promise<StoreConfig>
}

export function createStoreApi(ctx: ApiContext): StoreApi {
  return {
    catalog(query: StoreCatalogQuery = {}, options: RequestOptions = {}): Promise<CatalogPage> {
      return fetchResource(
        ctx,
        CatalogPageSchema,
        'GET',
        '/api/v1/store/catalog',
        // Only the fields the caller set travel in the query string.
        {
          query: buildQuery({
            query: query.query,
            kind: query.kind,
            cursor: query.cursor,
            limit: query.limit,
          }),
        },
        options.signal,
      )
    },

    entry(packageId: string, options: RequestOptions = {}): Promise<StoreEntry> {
      return fetchResource(
        ctx,
        StoreEntrySchema,
        'GET',
        `/api/v1/store/packages/${encodeURIComponent(packageId)}`,
        {},
        options.signal,
      )
    },

    refresh(options: RequestOptions = {}): Promise<Refreshed> {
      return fetchResource(ctx, RefreshedSchema, 'POST', '/api/v1/store/refresh', {}, options.signal)
    },

    install(
      packageId: string,
      version: string,
      body: InstallBody = {},
      options: RequestOptions = {},
    ): Promise<InstallPreview | InstalledRecord> {
      return fetchResourceOrPending(
        ctx,
        InstalledRecordSchema,
        { status: 202, schema: InstallPreviewSchema },
        'POST',
        `/api/v1/store/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(version)}/install`,
        { body },
        options.signal,
      )
    },

    uninstall(packageId: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/store/packages/${encodeURIComponent(packageId)}`,
        {},
        options.signal,
      )
    },

    installed(options: RequestOptions = {}): Promise<InstalledList> {
      return fetchResource(ctx, InstalledListSchema, 'GET', '/api/v1/store/installed', {}, options.signal)
    },

    check(options: RequestOptions = {}): Promise<UpdateCheckList> {
      return fetchResource(ctx, UpdateCheckListSchema, 'POST', '/api/v1/store/check', {}, options.signal)
    },

    installLocal(body: LocalInstallBody, options: RequestOptions = {}): Promise<LocalInspection | InstalledRecord> {
      return fetchResourceOrPending(
        ctx,
        InstalledRecordSchema,
        { status: 202, schema: LocalInspectionSchema },
        'POST',
        '/api/v1/store/local',
        { body },
        options.signal,
      )
    },

    getConfig(options: RequestOptions = {}): Promise<StoreConfig> {
      return fetchResource(ctx, StoreConfigSchema, 'GET', '/api/v1/store/config', {}, options.signal)
    },

    updateConfig(body: UpdateStoreConfigBody, options: RequestOptions = {}): Promise<StoreConfig> {
      return fetchResource(ctx, StoreConfigSchema, 'PATCH', '/api/v1/store/config', { body }, options.signal)
    },
  }
}
