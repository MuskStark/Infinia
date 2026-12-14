import { z } from 'zod'

import type { Clock, JsonValue } from '@infinia/v2-protocol'

import type { Tool } from '../../types.js'

/**
 * The `todo` tool (builtin.md, card R1.10): replaces, reads or clears the
 * session's todo list shown to the user. It touches no file system — the
 * list lives in the injected store's key-value area under a per-session
 * key, so it persists across the session's turns and is invisible to other
 * sessions (the tool contract's write+workspace capability still gates it,
 * per the S-02 自定决策 that read-only sessions are denied).
 *
 * C26〔2026-12-04 补〕: the write path stores an envelope
 * `{ items: [...], updatedAt: <ISO> }` — the timestamp feeds the R39
 * stale-todo cadence through the session wiring's `todoLastChangedAt`
 * resolver ({@link todoUpdatedAtOf}). Legacy bare-array values (pre-C26)
 * stay readable; they carry no timestamp.
 */

export const TODO_STORE_KEY_PREFIX = 'todo:'
export const TODO_MAX_ITEMS = 50
export const TODO_MAX_CONTENT_CHARS = 500

const TodoStatusSchema = z.enum(['pending', 'in-progress', 'completed'])
export type TodoStatus = z.infer<typeof TodoStatusSchema>

const TodoItemSchema = z.strictObject({
  content: z.string().min(1).max(TODO_MAX_CONTENT_CHARS),
  status: TodoStatusSchema,
})

export interface TodoItem {
  content: string
  status: TodoStatus
}

export interface PositionedTodoItem extends TodoItem {
  /** One-based ordinal in the current list. */
  position: number
}

export const TodoInputSchema = z
  .strictObject({
    operation: z.enum(['write', 'read', 'clear']),
    items: z.array(TodoItemSchema).min(1).max(TODO_MAX_ITEMS).optional(),
  })
  .superRefine((value, issues) => {
    if (value.operation === 'write' && value.items === undefined) {
      issues.addIssue({ code: 'custom', path: ['items'], message: 'write requires items' })
    }
    if (value.operation !== 'write' && value.items !== undefined) {
      issues.addIssue({
        code: 'custom',
        path: ['items'],
        message: `${value.operation} must not carry items`,
      })
    }
  })
export type TodoInput = z.infer<typeof TodoInputSchema>

/** Defensive re-parse of the stored items: corrupt entries are skipped. */
function parseItems(value: unknown): TodoItem[] {
  if (!Array.isArray(value)) return []
  const items: TodoItem[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const record = entry as { content?: unknown; status?: unknown }
    const status = TodoItemSchema.shape.status.safeParse(record.status)
    if (typeof record.content !== 'string' || !status.success) continue
    items.push({ content: record.content, status: status.data })
  }
  return items
}

/** Defensive re-parse of the stored value: legacy array or C26 envelope. */
function parseStored(value: JsonValue | null): TodoItem[] {
  if (value === null) return []
  if (Array.isArray(value)) return parseItems(value)
  if (typeof value === 'object') {
    return parseItems((value as { items?: unknown }).items)
  }
  return []
}

/**
 * C26〔2026-12-04 补〕: the write timestamp of a stored todo value, as epoch
 * ms — the host seam behind the machine's R39 `todoLastChangedAt` option.
 * The value is the whole KV entry under `todo:<sessionId>`:
 * - `null` (never written, or cleared) → `null`: nothing to be stale about,
 *   the reminder never fires;
 * - a legacy bare-array entry → `0` (epoch): no timestamp stored, every
 *   completed step counts;
 * - an envelope without a usable `updatedAt` → `0` as well (the card's
 *   "missing → epoch 0" rule);
 * - an envelope with an ISO-string or numeric `updatedAt` → its epoch ms;
 *   an unparseable string → `0`.
 */
export function todoUpdatedAtOf(value: JsonValue | null): number | null {
  if (value === null) return null
  if (Array.isArray(value)) return 0
  if (typeof value !== 'object') return 0
  const updatedAt = (value as { updatedAt?: unknown }).updatedAt
  if (typeof updatedAt === 'number' && Number.isFinite(updatedAt)) return updatedAt
  if (typeof updatedAt === 'string') {
    const ms = Date.parse(updatedAt)
    if (Number.isFinite(ms)) return ms
  }
  return 0
}

function withPositions(items: TodoItem[]): PositionedTodoItem[] {
  return items.map((item, index) => ({ ...item, position: index + 1 }))
}

/**
 * `clock` timestamps the C26 `updatedAt` envelope field (memory-tool
 * precedent: optional injection with a wall-clock fallback — `ToolContext`
 * carries no clock port).
 */
export function createTodoTool(clock?: Clock): Tool<TodoInput> {
  const nowIso = (): string => new Date(clock !== undefined ? clock.now() : Date.now()).toISOString()
  return {
    name: 'todo',
    description: `Read, replace or clear the session's todo list shown to the user.`,
    inputSchema: TodoInputSchema,
    capability: { effect: 'write', scope: 'workspace' },
    // R38: only the read operation claims concurrency safety — write/clear
    // mutate the stored list and stay serial.
    concurrentSafe: (input) => input.operation === 'read',
    async execute(input, ctx) {
      const key = `${TODO_STORE_KEY_PREFIX}${ctx.sessionId}`
      if (input.operation === 'write') {
        // The schema's superRefine guarantees items for write; the fallback
        // keeps the type honest without an assertion.
        const items: TodoItem[] = input.items ?? []
        // C26: the envelope's `updatedAt` drives the R39 stale-todo cadence.
        const stored: JsonValue = {
          items: items.map((item) => ({
            content: item.content,
            status: item.status,
          })),
          updatedAt: nowIso(),
        }
        await ctx.ports.store.set(key, stored)
        return { ok: true, output: { items: withPositions(items) } }
      }
      if (input.operation === 'clear') {
        await ctx.ports.store.delete(key)
        return { ok: true, output: { items: [] } }
      }
      const stored = await ctx.ports.store.get(key)
      return { ok: true, output: { items: withPositions(parseStored(stored)) } }
    },
    target: () => 'todo',
    summarize: (output) => {
      const items = (output as { items?: unknown }).items
      const list = Array.isArray(items) ? items : []
      let done = 0
      for (const item of list) {
        if ((item as { status?: unknown }).status === 'completed') done += 1
      }
      return `todo: ${String(list.length)} items (${String(done)} done)`
    },
  }
}
