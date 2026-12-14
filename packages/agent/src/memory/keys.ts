import { z } from 'zod'

import type { StorePort } from '@infinia/v2-protocol'

import { MemoryError, firstMemoryIssuePath } from './errors.js'

/**
 * Entry shape, key layout and id generation (specs/memory/SPEC.md「条目形状」
 * and「存储」). The seven-field entry is self-describing — visibility is judged
 * from `sessionId`/`workspaceRoot`, never from key parsing; the keys below are
 * storage detail kept here so every writer agrees on one layout.
 */

export const MEMORY_TEXT_MIN_CHARS = 1
export const MEMORY_TEXT_MAX_CHARS = 2000
export const MEMORY_ID_PREFIX = 'mem_'
export const MEMORY_ID_RANDOM_LENGTH = 12

export const MEMORY_ROOT_PREFIX = 'memory/'
export const MEMORY_GLOBAL_PREFIX = 'memory/global/'
export const MEMORY_PROJECT_PREFIX = 'memory/project/'
export const MEMORY_SESSION_PREFIX = 'memory/session/'

export const MemoryScopeSchema = z.enum(['session', 'project', 'global'])
export type MemoryScope = z.infer<typeof MemoryScopeSchema>

/** The frozen seven-field entry (R1): `id`/`createdAt` immutable. */
export const MemoryEntrySchema = z.strictObject({
  id: z.string(),
  text: z.string(),
  scope: MemoryScopeSchema,
  sessionId: z.string().nullable(),
  workspaceRoot: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type MemoryEntry = z.infer<typeof MemoryEntrySchema>

/** 1–2000 characters, non-blank after trim (R1). */
export const MemoryTextSchema = z
  .string()
  .min(MEMORY_TEXT_MIN_CHARS)
  .max(MEMORY_TEXT_MAX_CHARS)
  .refine((text) => text.trim() !== '', { message: 'text must not be blank' })

/** Key layout per「存储」: global, project (encoded root) and session scopes. */
export function globalMemoryKey(id: string): string {
  return `${MEMORY_GLOBAL_PREFIX}${id}`
}

export function projectMemoryPrefix(workspaceRoot: string): string {
  return `${MEMORY_PROJECT_PREFIX}${encodeURIComponent(workspaceRoot)}/`
}

export function projectMemoryKey(workspaceRoot: string, id: string): string {
  return `${projectMemoryPrefix(workspaceRoot)}${id}`
}

export function sessionMemoryPrefix(sessionId: string): string {
  return `${MEMORY_SESSION_PREFIX}${sessionId}/`
}

export function sessionMemoryKey(sessionId: string, id: string): string {
  return `${sessionMemoryPrefix(sessionId)}${id}`
}

/** R2: `mem_` + 12 lowercase base36 digits. */
export function newMemoryId(): string {
  let random = ''
  while (random.length < MEMORY_ID_RANDOM_LENGTH) {
    random += Math.random().toString(36).slice(2)
  }
  return `${MEMORY_ID_PREFIX}${random.slice(0, MEMORY_ID_RANDOM_LENGTH)}`
}

/**
 * One id lookup over the whole memory key space: ids never contain `/`, so the
 * last segment identifies the entry regardless of scope.
 */
export async function findStoredEntry(
  store: StorePort,
  id: string,
): Promise<{ key: string; entry: MemoryEntry } | null> {
  if (id === '') return null
  const keys = await store.list(MEMORY_ROOT_PREFIX)
  const suffix = `/${id}`
  const match = keys.find((key) => key.endsWith(suffix))
  if (match === undefined) return null
  const stored = await store.get(match)
  const parsed = MemoryEntrySchema.safeParse(stored)
  return parsed.success ? { key: match, entry: parsed.data } : null
}

/**
 * Reads every stored entry under `prefix`, skipping values that no longer
 * parse (corrupt entries are dead data, never errors — same posture as the
 * todo list's defensive re-parse).
 */
export async function readEntriesUnder(store: StorePort, prefix: string): Promise<MemoryEntry[]> {
  const keys = await store.list(prefix)
  const entries: MemoryEntry[] = []
  for (const key of keys) {
    const parsed = MemoryEntrySchema.safeParse(await store.get(key))
    if (parsed.success) entries.push(parsed.data)
  }
  return entries
}

/** `INVALID_BODY` from a zod failure, `details.path` on the first issue (R6). */
export function invalidBodyOf(error: z.ZodError, message: string): MemoryError {
  return new MemoryError('INVALID_BODY', message, firstMemoryIssuePath(error))
}
