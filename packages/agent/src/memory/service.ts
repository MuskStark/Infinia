import { z } from 'zod'

import type { Clock, JsonValue, StorePort } from '@infinia/v2-protocol'

import { MemoryError } from './errors.js'
import {
  MemoryEntrySchema,
  MemoryScopeSchema,
  MemoryTextSchema,
  findStoredEntry,
  globalMemoryKey,
  invalidBodyOf,
  newMemoryId,
  projectMemoryKey,
  sessionMemoryKey,
  sessionMemoryPrefix,
} from './keys.js'
import type { MemoryEntry, MemoryScope } from './keys.js'
import { buildMemoryPromptBlock } from './prompt.js'
import { visibleEntries } from './visible.js'

/**
 * Memory entry service (specs/memory/SPEC.md; card R2.7): CRUD over the
 * `StorePort` key-value area with the three-scope visibility rules, the HTTP
 * list contract and the per-turn injection text. No I/O of its own — storage
 * goes through the injected store, time through the injected clock, and the
 * current workspace binding through an injected read-only provider (组装根
 * 注入；未提供即视为未绑定).
 */

export interface MemoryServiceOptions {
  store: StorePort
  clock: Clock
  /** Read-only provider of the current workspace binding; absent = unbound. */
  workspaceRoot?: (() => Promise<string | null>) | undefined
}

export interface MemoryListQuery {
  scope?: MemoryScope | undefined
  sessionId?: string | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

export interface MemoryPage<T = MemoryEntry> {
  items: T[]
  nextCursor: string | null
}

/** `POST /api/v1/memory` body (R6 shape; owner cross-checks below). */
export const MemoryCreateBodySchema = z.strictObject({
  text: MemoryTextSchema,
  scope: MemoryScopeSchema,
  sessionId: z.string().min(1).optional(),
})
export type MemoryCreateBody = z.infer<typeof MemoryCreateBodySchema>

/** `PATCH /api/v1/memory/:id` body — the only mutable field is `text` (R1/R8). */
export const MemoryUpdateBodySchema = z.strictObject({ text: MemoryTextSchema })
export type MemoryUpdateBody = z.infer<typeof MemoryUpdateBodySchema>

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

function toJson(entry: MemoryEntry): JsonValue {
  return entry
}

export class MemoryService {
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly workspaceRoot: (() => Promise<string | null>) | undefined

  constructor(options: MemoryServiceOptions) {
    this.store = options.store
    this.clock = options.clock
    this.workspaceRoot = options.workspaceRoot
  }

  // --- CRUD (S-09 HTTP routes) -------------------------------------------------

  /**
   * `GET /api/v1/memory` — the visible universe ordered by `createdAt`
   * ascending, cursor-paginated (R5). `scope=session` requires `sessionId`;
   * `scope=project` filters by the current binding; scope omitted returns all
   * three scopes with session entries only when the query names them.
   */
  async list(query: MemoryListQuery = {}): Promise<MemoryPage> {
    let scope: MemoryScope | undefined
    if (query.scope !== undefined) {
      const parsed = MemoryScopeSchema.safeParse(query.scope)
      if (!parsed.success) {
        throw new MemoryError('INVALID_QUERY', "query parameter 'scope' is not a memory scope", 'scope')
      }
      scope = parsed.data
    }
    const sessionId = query.sessionId
    if (sessionId !== undefined && sessionId === '') {
      throw new MemoryError('INVALID_QUERY', "query parameter 'sessionId' must not be empty", 'sessionId')
    }
    if (scope === 'session' && sessionId === undefined) {
      throw new MemoryError('INVALID_QUERY', "scope=session requires the 'sessionId' query parameter", 'sessionId')
    }
    const root = await this.currentRoot()
    const entries = await visibleEntries(this.store, { sessionId, workspaceRoot: root, scope })
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT)))
    let start = 0
    if (query.cursor !== undefined && query.cursor !== '') {
      const index = entries.findIndex((entry) => entry.id === query.cursor)
      if (index >= 0) start = index + 1
    }
    const page = entries.slice(start, start + limit)
    const last = page[page.length - 1]
    const more = start + limit < entries.length
    return { items: page, nextCursor: more && last !== undefined ? last.id : null }
  }

  /**
   * `POST /api/v1/memory` (R8) — user-created entry with the full field set.
   * Owner rules: `session` requires `sessionId`; `project`/`global` refuse it;
   * `project` additionally requires a bound workspace (mapped to 422
   * `UNPROCESSABLE_WORKSPACE_UNBOUND` by the route). specs/projects R4 (card
   * P2): `projectRootOverride` is the composition-root/extraction seam — the
   * auto-extraction of a project session stores under THAT session's project
   * directory instead of the process-wide binding.
   */
  async create(body: unknown, projectRootOverride?: string): Promise<MemoryEntry> {
    const parsed = MemoryCreateBodySchema.safeParse(body)
    if (!parsed.success) throw invalidBodyOf(parsed.error, 'memory create body failed schema validation')
    const data: MemoryCreateBody = parsed.data
    if (data.scope === 'session' && data.sessionId === undefined) {
      throw new MemoryError('INVALID_BODY', 'scope=session requires sessionId', 'sessionId')
    }
    if (data.scope !== 'session' && data.sessionId !== undefined) {
      throw new MemoryError('INVALID_BODY', `scope=${data.scope} must not carry sessionId`, 'sessionId')
    }
    const now = this.now()
    const id = await this.freshId()
    let key: string
    let entry: MemoryEntry
    if (data.scope === 'project') {
      const root = projectRootOverride ?? (await this.currentRoot())
      if (root === null || root === '') {
        throw new MemoryError('WORKSPACE_UNBOUND', 'project memories need a bound workspace root')
      }
      key = projectMemoryKey(root, id)
      entry = {
        id,
        text: data.text,
        scope: 'project',
        sessionId: null,
        workspaceRoot: root,
        createdAt: now,
        updatedAt: now,
      }
    } else if (data.scope === 'session' && data.sessionId !== undefined) {
      key = sessionMemoryKey(data.sessionId, id)
      entry = {
        id,
        text: data.text,
        scope: 'session',
        sessionId: data.sessionId,
        workspaceRoot: null,
        createdAt: now,
        updatedAt: now,
      }
    } else {
      key = globalMemoryKey(id)
      entry = {
        id,
        text: data.text,
        scope: 'global',
        sessionId: null,
        workspaceRoot: null,
        createdAt: now,
        updatedAt: now,
      }
    }
    await this.store.set(key, toJson(entry))
    return entry
  }

  /**
   * `PATCH /api/v1/memory/:id` (R8) — only `text` changes, `updatedAt`
   * refreshes, everything else is immutable. Unknown or unreachable ids (a
   * project entry whose binding has changed) are `MEMORY_NOT_FOUND`.
   */
  async updateText(id: string, body: unknown): Promise<MemoryEntry> {
    const parsed = MemoryUpdateBodySchema.safeParse(body)
    if (!parsed.success) throw invalidBodyOf(parsed.error, 'memory patch body failed schema validation')
    const found = await this.requireReachable(id)
    const updated: MemoryEntry = { ...found.entry, text: parsed.data.text, updatedAt: this.now() }
    await this.store.set(found.key, toJson(updated))
    return updated
  }

  /** `DELETE /api/v1/memory/:id` (R8) — deliberately not idempotent. */
  async remove(id: string): Promise<void> {
    const found = await this.requireReachable(id)
    await this.store.delete(found.key)
  }

  /**
   * R9/E11 cascade helper for `DELETE /api/v1/sessions/:id`: removes every
   * session-scope entry of the session; project and global entries survive.
   * Returns the number of keys removed.
   */
  async deleteSessionMemories(sessionId: string): Promise<number> {
    const keys = await this.store.list(sessionMemoryPrefix(sessionId))
    for (const key of keys) await this.store.delete(key)
    return keys.length
  }

  /**
   * R7 injection: the fixed prompt block over the session's visible universe
   * (own session entries + the given workspace's project entries + global),
   * oldest first, capped at 100 entries / 16 KiB. `''` = nothing to inject.
   */
  async promptMemories(sessionId: string, workspaceRoot: string): Promise<string> {
    const entries = await visibleEntries(this.store, {
      sessionId,
      workspaceRoot,
    })
    return buildMemoryPromptBlock(entries)
  }

  // --- internals ----------------------------------------------------------------

  private now(): string {
    return new Date(this.clock.now()).toISOString()
  }

  private async currentRoot(): Promise<string | null> {
    if (this.workspaceRoot === undefined) return null
    const root = await this.workspaceRoot()
    return root === '' ? null : root
  }

  /** R2: generate → check for a collision → regenerate on one. */
  private async freshId(): Promise<string> {
    let id = newMemoryId()
    while ((await findStoredEntry(this.store, id)) !== null) id = newMemoryId()
    return id
  }

  /**
   * HTTP reachability (R8): everything stored is reachable except project
   * entries outside the current binding (换绑后旧绑定条目不可见也不可达).
   */
  private async requireReachable(id: string): Promise<{ key: string; entry: MemoryEntry }> {
    const found = await findStoredEntry(this.store, id)
    if (found === null) {
      throw new MemoryError('MEMORY_NOT_FOUND', `memory '${id}' does not exist`)
    }
    if (found.entry.scope === 'project') {
      const root = await this.currentRoot()
      if (root === null || root !== found.entry.workspaceRoot) {
        throw new MemoryError('MEMORY_NOT_FOUND', `memory '${id}' does not exist`)
      }
    }
    return found
  }
}
