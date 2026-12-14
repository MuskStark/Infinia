import { z } from 'zod'

import type { Clock, StorePort } from '@infinia/v2-protocol'

import type { Tool } from '../tools/types.js'
import {
  MEMORY_TEXT_MAX_CHARS,
  MemoryScopeSchema,
  MemoryTextSchema,
  findStoredEntry,
  globalMemoryKey,
  newMemoryId,
  projectMemoryKey,
  sessionMemoryKey,
} from './keys.js'
import type { MemoryEntry } from './keys.js'
import { isVisibleToSession, visibleEntries } from './visible.js'

/**
 * The `memory` tool (specs/memory/SPEC.md「`memory` 工具契约」, card R2.7) —
 * the only model-side write entry (R10): explicit add/update/delete/list over
 * the session's visible universe. Owner information never appears in the
 * input schema (R6): the session comes from `ctx.sessionId`, the workspace
 * from `ctx.workspaceRoot` (`''` = unbound), so a model cannot point at
 * another session's memories. Capability is `write + workspace` (R5).
 */

export const MEMORY_TOOL_NAME = 'memory'

/** Fixed model-facing description (tool contract table). */
export const MEMORY_TOOL_DESCRIPTION =
  'Persist, update, delete, or list user memories across sessions. Scope: session (this conversation), project (this workspace), or global (everywhere).'

export const MemoryToolInputSchema = z
  .strictObject({
    action: z.enum(['add', 'update', 'delete', 'list']),
    text: MemoryTextSchema.optional(),
    scope: MemoryScopeSchema.optional(),
    id: z.string().min(1).optional(),
  })
  .superRefine((value, issues) => {
    if (value.action === 'add') {
      if (value.text === undefined) {
        issues.addIssue({ code: 'custom', path: ['text'], message: 'add requires text' })
      }
      if (value.scope === undefined) {
        issues.addIssue({ code: 'custom', path: ['scope'], message: 'add requires scope' })
      }
    }
    if (value.action === 'update') {
      if (value.id === undefined) {
        issues.addIssue({ code: 'custom', path: ['id'], message: 'update requires id' })
      }
      if (value.text === undefined) {
        issues.addIssue({ code: 'custom', path: ['text'], message: 'update requires text' })
      }
    }
    if (value.action === 'delete' && value.id === undefined) {
      issues.addIssue({ code: 'custom', path: ['id'], message: 'delete requires id' })
    }
  })
export type MemoryToolInput = z.infer<typeof MemoryToolInputSchema>

type ToolFailure = { ok: false; error: { code: string; message: string } }

function failure(code: string, message: string): ToolFailure {
  return { ok: false, error: { code, message } }
}

export function createMemoryTool(clock?: Clock): Tool<MemoryToolInput> {
  const nowIso = (): string => new Date((clock !== undefined ? clock.now() : Date.now())).toISOString()
  return {
    name: MEMORY_TOOL_NAME,
    description: MEMORY_TOOL_DESCRIPTION,
    inputSchema: MemoryToolInputSchema,
    capability: { effect: 'write', scope: 'workspace' },
    async execute(input, ctx) {
      const store: StorePort = ctx.ports.store
      const root = ctx.workspaceRoot === '' ? null : ctx.workspaceRoot
      if (input.action === 'add') {
        const scope = input.scope as Exclude<typeof input.scope, undefined>
        if (scope === 'project' && root === null) {
          return failure('WORKSPACE_UNBOUND', 'project memories need a bound workspace root')
        }
        const now = nowIso()
        const id = await freshId(store)
        const entry: MemoryEntry = {
          id,
          text: input.text as string,
          scope,
          sessionId: scope === 'session' ? ctx.sessionId : null,
          workspaceRoot: scope === 'project' ? (root as string) : null,
          createdAt: now,
          updatedAt: now,
        }
        await store.set(memoryKeyOf(entry), entry)
        return { ok: true, output: { id: entry.id, scope: entry.scope, createdAt: entry.createdAt } }
      }
      if (input.action === 'update') {
        const id = input.id as string
        const found = await findStoredEntry(store, id)
        if (found === null || !isVisibleToSession(found.entry, ctx.sessionId, root)) {
          return failure('MEMORY_NOT_FOUND', `memory '${id}' does not exist in the visible universe`)
        }
        const updated: MemoryEntry = { ...found.entry, text: input.text as string, updatedAt: nowIso() }
        await store.set(found.key, updated)
        return { ok: true, output: { id: updated.id, updatedAt: updated.updatedAt } }
      }
      if (input.action === 'delete') {
        const id = input.id as string
        const found = await findStoredEntry(store, id)
        if (found === null || !isVisibleToSession(found.entry, ctx.sessionId, root)) {
          return failure('MEMORY_NOT_FOUND', `memory '${id}' does not exist in the visible universe`)
        }
        await store.delete(found.key)
        return { ok: true, output: { id, deleted: true } }
      }
      if (input.scope === 'project' && root === null) {
        return failure('WORKSPACE_UNBOUND', 'project memories need a bound workspace root')
      }
      const entries = await visibleEntries(store, {
        sessionId: ctx.sessionId,
        workspaceRoot: root,
        ...(input.scope === undefined ? {} : { scope: input.scope }),
      })
      return {
        ok: true,
        output: {
          memories: entries.map((entry) => ({
            id: entry.id,
            text: entry.text,
            scope: entry.scope,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          })),
          truncated: false,
        },
      }
    },
    target: (input) => input.action,
    summarize: summarizeOutput,
  }
}

function memoryKeyOf(entry: MemoryEntry): string {
  if (entry.scope === 'session' && entry.sessionId !== null) {
    return sessionMemoryKey(entry.sessionId, entry.id)
  }
  if (entry.scope === 'project' && entry.workspaceRoot !== null) {
    return projectMemoryKey(entry.workspaceRoot, entry.id)
  }
  return globalMemoryKey(entry.id)
}

/** R2: generate → check for a collision → regenerate on one. */
async function freshId(store: StorePort): Promise<string> {
  let id = newMemoryId()
  while ((await findStoredEntry(store, id)) !== null) id = newMemoryId()
  return id
}

/** The four summaries of the tool contract table, told apart by output shape. */
function summarizeOutput(output: unknown): string {
  const record = output as { id?: unknown; scope?: unknown; updatedAt?: unknown; deleted?: unknown; memories?: unknown[] }
  if (record.memories !== undefined) return `listed ${String(record.memories.length)} memories`
  if (record.deleted === true && typeof record.id === 'string') return `deleted memory ${record.id}`
  if (record.updatedAt !== undefined && typeof record.id === 'string') return `updated memory ${record.id}`
  if (typeof record.id === 'string' && typeof record.scope === 'string') {
    return `added ${record.scope} memory ${record.id}`
  }
  return 'memory'
}
