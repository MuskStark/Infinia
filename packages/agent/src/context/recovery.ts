import type { ChatMessage, JsonValue } from '@infinia/v2-protocol'

/**
 * Post-compaction recovery context (S-05 R21/R22, 〔2026-12-04 补〕; design
 * reference: ZCode `rewind-compact.md`「Compact 之后的上下文布局」): the
 * four-section summary alone loses the working scene — which files were being
 * edited, the todo list, the skills listing. These pure helpers render the
 * `<recovery-context>` block that rides the summary message and derive the
 * recent file targets from the working set. The dynamic parts (todo text,
 * skills listing) come from the host through the machine's optional
 * `recoveryContext` dep; this module owns the template and the `(none)`
 * fallbacks only.
 */

/** Tools whose `path` argument marks a file the working scene depends on (R22). */
const FILE_TARGET_TOOLS = new Set(['read-file', 'edit-file', 'write-file'])

/** R22: at most the 5 most recently used file targets. */
const MAX_RECENT_FILES = 5

/** The state the machine hands its optional `recoveryContext` dep (S-01 R34). */
export interface RecoveryContextState {
  /** Owning session; the host keys its per-session todo store with it. */
  sessionId: string
  /** R22 derivation over the working set the compaction receives. */
  recentFilePaths: string[]
  /** Turns started by this runtime (1 on the first turn). */
  turnCount: number
}

/** The data sources of one `<recovery-context>` block (R21). */
export interface RecoveryContextParts {
  recentFilePaths: readonly string[]
  /** Pre-rendered todo list text; '' renders as `(none)`. */
  todoText: string
  /** Pre-rendered skills listing lines; '' renders as `(none)`. */
  skillsListing: string
}

/**
 * R22: scan the working set in order; every `tool_call` of the three file
 * tools with a non-empty string `path` registers that path, and a repeated
 * path moves to the end (ordering by last occurrence, most recent last).
 * Other tools and calls without a string `path` are ignored. Returns the
 * last {@link MAX_RECENT_FILES} entries of that sequence.
 */
export function deriveRecentFilePaths(messages: readonly ChatMessage[]): string[] {
  const order: string[] = []
  const seen = new Set<string>()
  for (const message of messages) {
    for (const part of message.content) {
      if (part.type !== 'tool_call' || !FILE_TARGET_TOOLS.has(part.name)) continue
      const path = pathArgumentOf(part.arguments)
      if (path === null) continue
      if (seen.has(path)) {
        const index = order.indexOf(path)
        if (index >= 0) order.splice(index, 1)
      } else {
        seen.add(path)
      }
      order.push(path)
    }
  }
  return order.slice(Math.max(0, order.length - MAX_RECENT_FILES))
}

function pathArgumentOf(argumentsValue: JsonValue): string | null {
  if (typeof argumentsValue !== 'object' || argumentsValue === null || Array.isArray(argumentsValue)) {
    return null
  }
  const path = argumentsValue.path
  return typeof path === 'string' && path !== '' ? path : null
}

/**
 * R21: the exact `<recovery-context>` template; empty inputs render their
 * line as `(none)`. The block is appended to the summary message text by
 * `withSummaryMessage` (S-05 R8/R21) and is not subject to the R12 trim —
 * every part is bounded by its own source.
 */
export function buildRecoveryContextBlock(parts: RecoveryContextParts): string {
  const files = parts.recentFilePaths.length > 0 ? parts.recentFilePaths.join(', ') : '(none)'
  const todo = parts.todoText !== '' ? parts.todoText : '(none)'
  const skills = parts.skillsListing !== '' ? parts.skillsListing : '(none)'
  return [
    '<recovery-context>',
    `Recent files (re-read before editing): ${files}`,
    'Todo state:',
    todo,
    'Available skills:',
    skills,
    '</recovery-context>',
  ].join('\n')
}
