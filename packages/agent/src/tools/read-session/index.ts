import { z } from 'zod'

import type { Event, StorePort } from '@infinia/v2-protocol'

import type { Tool, ToolContext, ToolResult } from '../types.js'
import { clampInt, toolError, toolOutput } from '../files/internal/paths.js'

/**
 * read-session (card R2.12, specs/tools/builtin.md §read-session
 * 〔2026-12-03 补〕): read a folded transcript of *another* session so a
 * subagent or a fresh session can reference earlier work. The `StorePort` is
 * injected at the factory (the composition root wires it in a later card);
 * frames are folded into one-line summaries — user inputs, assistant text
 * bodies (reasoning is never included), tool name+target, turn outcomes —
 * with `afterSeq` paging, a `limit` and a truncation marker. Pure folding;
 * the port is the only I/O seam.
 */

/** Tool error codes (builtin.md; INVALID_INPUT comes from the runner). */
export const READ_SESSION_ERROR_CODES = {
  notFound: 'SESSION_NOT_FOUND',
} as const

/** Entry-count bounds (builtin.md: 1–200, default 50, out-of-range clamps). */
export const READ_SESSION_MAX_ENTRIES = 200
export const READ_SESSION_DEFAULT_LIMIT = 50
/** Per-entry text budget; longer bodies end with an ellipsis (builtin.md). */
export const READ_SESSION_MAX_TEXT_CHARS = 2000

export const readSessionInputSchema = z.strictObject({
  /** The other session to read; must exist in the store (SESSION_NOT_FOUND). */
  sessionId: z.string().min(1).max(128),
  /** Paging cursor: only frames with `seq` greater than this are folded. */
  afterSeq: z.number().int().default(0),
  /** Entry cap; clamped into 1–200 (builtin.md 超界取边界值). */
  limit: z.number().int().default(READ_SESSION_DEFAULT_LIMIT),
})

export type ReadSessionInput = z.infer<typeof readSessionInputSchema>

/** One folded transcript line (builtin.md 成功输出). */
export interface SessionEntry {
  /** `seq` of the frame that produced the entry (the paging anchor). */
  seq: number
  kind: 'user' | 'assistant' | 'tool' | 'turn'
  text: string
  /** Timestamp of the frame that produced the entry. */
  ts: string
}

/** The successful output shape (builtin.md). */
export interface ReadSessionOutput {
  sessionId: string
  entries: SessionEntry[]
  truncated: boolean
  /** Pass as the next call's `afterSeq` to continue reading. */
  lastSeq: number
}

/** Factory dependencies: the store backing the session logs. */
export interface ReadSessionToolDeps {
  store: StorePort
}

function capped(text: string): string {
  return text.length > READ_SESSION_MAX_TEXT_CHARS ? `${text.slice(0, READ_SESSION_MAX_TEXT_CHARS)}…` : text
}

/** One text message being accumulated across `message.delta` frames. */
interface TextDraft {
  seq: number
  ts: string
  text: string
}

/**
 * Fold frames (ascending `seq`) into transcript entries (builtin.md 语义).
 * Text parts accumulate their deltas and surface at `message.completed`;
 * reasoning parts are dropped entirely; a tool call is one entry carrying
 * `<tool> <target>` (plus ` (failed)` on failure); turn terminals become
 * `turn` entries. Everything else produces nothing.
 */
export function summarizeSessionFrames(frames: readonly Event[]): SessionEntry[] {
  const entries: SessionEntry[] = []
  const texts = new Map<string, TextDraft>()
  const tools = new Map<string, SessionEntry>()

  for (const frame of frames) {
    switch (frame.type) {
      case 'turn.started': {
        if (frame.payload.input !== undefined) {
          entries.push({ seq: frame.seq, kind: 'user', text: capped(frame.payload.input.text), ts: frame.ts })
        }
        break
      }
      case 'message.started': {
        if (frame.payload.part === 'text') {
          texts.set(frame.payload.messageId, { seq: frame.seq, ts: frame.ts, text: '' })
        }
        break
      }
      case 'message.delta': {
        const draft = texts.get(frame.payload.messageId)
        if (draft !== undefined) draft.text += frame.payload.text
        break
      }
      case 'message.completed': {
        const draft = texts.get(frame.payload.messageId)
        if (draft !== undefined) {
          texts.delete(frame.payload.messageId)
          entries.push({ seq: draft.seq, kind: 'assistant', text: capped(draft.text), ts: draft.ts })
        }
        break
      }
      case 'tool.call.created': {
        const entry: SessionEntry = {
          seq: frame.seq,
          kind: 'tool',
          text: `${frame.payload.tool} ${frame.payload.target}`,
          ts: frame.ts,
        }
        entries.push(entry)
        tools.set(frame.payload.callId, entry)
        break
      }
      case 'tool.call.failed': {
        const entry = tools.get(frame.payload.callId)
        if (entry !== undefined) entry.text += ' (failed)'
        break
      }
      case 'turn.completed': {
        entries.push({ seq: frame.seq, kind: 'turn', text: 'turn completed', ts: frame.ts })
        break
      }
      case 'turn.failed': {
        entries.push({
          seq: frame.seq,
          kind: 'turn',
          text: `turn failed (${frame.payload.error.code})`,
          ts: frame.ts,
        })
        break
      }
      case 'turn.cancelled': {
        entries.push({ seq: frame.seq, kind: 'turn', text: 'turn cancelled', ts: frame.ts })
        break
      }
      default:
        break
    }
  }

  // A log that ends mid-message still shows the text written so far.
  for (const draft of texts.values()) {
    entries.push({ seq: draft.seq, kind: 'assistant', text: capped(draft.text), ts: draft.ts })
  }
  return entries.sort((a, b) => a.seq - b.seq)
}

async function executeReadSession(
  deps: ReadSessionToolDeps,
  input: ReadSessionInput,
  _ctx: ToolContext,
): Promise<ToolResult> {
  const afterSeq = clampInt(input.afterSeq, 0, Number.MAX_SAFE_INTEGER)
  const limit = clampInt(input.limit, 1, READ_SESSION_MAX_ENTRIES)

  // One unfiltered read: emptiness means the session does not exist (an
  // existing session always carries at least `session.created`), which keeps
  // "unknown session" distinguishable from "nothing after afterSeq".
  const frames = await deps.store.read(input.sessionId)
  if (frames.length === 0) {
    return toolError(READ_SESSION_ERROR_CODES.notFound, `no such session: ${input.sessionId}`)
  }

  const relevant = frames.filter((frame) => frame.seq > afterSeq)
  const folded = summarizeSessionFrames(relevant)
  const truncated = folded.length > limit
  const kept = folded.slice(0, limit)
  const last = kept[kept.length - 1]
  const lastSeq = last !== undefined ? last.seq : (frames[frames.length - 1]?.seq ?? afterSeq)

  const output: ReadSessionOutput = {
    sessionId: input.sessionId,
    entries: kept,
    truncated,
    lastSeq,
  }
  return toolOutput(output)
}

/**
 * The read-session tool: capability read+workspace (builtin.md 清单). The
 * composition root wires `{store}` and registers it in a later card.
 */
export function createReadSessionTool(deps: ReadSessionToolDeps): Tool<ReadSessionInput> {
  return {
    name: 'read-session',
    description:
      'Read a folded transcript of another session: user inputs, assistant texts, tool calls and turn outcomes.',
    inputSchema: readSessionInputSchema,
    capability: { effect: 'read', scope: 'workspace' },
    execute: (input: ReadSessionInput, ctx: ToolContext) => executeReadSession(deps, input, ctx),
    target: (input) => input.sessionId,
    summarize: (output) => {
      const record = typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : {}
      const entries = Array.isArray(record.entries) ? record.entries.length : 0
      const id = typeof record.sessionId === 'string' ? record.sessionId : ''
      return `read session ${id.slice(0, 24)} (${entries} entries)`
    },
  }
}
