import { buildRecoveryContextBlock, TODO_STORE_KEY_PREFIX } from '@infinia/v2-agent'
import type { RecoveryContextState, SkillService } from '@infinia/v2-agent'
import type { JsonValue, StorePort } from '@infinia/v2-protocol'

/**
 * Host side of the compaction recovery context (S-01 R34 / S-05 R21, card
 * 〔2026-12-04 补〕): fills the core's `<recovery-context>` template with this
 * session's live working scene — the todo list from the shared store (the
 * same key the `todo` tool writes) and the skills listing rendered by the
 * same `SkillService` snapshot the system prompt uses. The machine calls this
 * before each successful compaction; a failure is degraded to no block by the
 * machine, so this module stays free of its own error policy.
 */

/** The seams the provider reads from (mirrors the system prompt's sources). */
export interface RecoveryContextSources {
  /** Refreshes the skill snapshot when stale (same seam as prompt.ts). */
  refreshSkills(): Promise<void>
  /** The skill registry; listing lines mirror the system prompt block. */
  skills: SkillService
  /** The key-value store holding the per-session todo list. */
  store: StorePort
}

/**
 * The machine-level `recoveryContext` dep: the rendered block for the derived
 * state, or null when there is nothing to say (the template's `(none)`
 * fallbacks make that case rare — the block is still more useful than null).
 */
export function createRecoveryContextProvider(
  sources: RecoveryContextSources,
): (state: RecoveryContextState) => Promise<string | null> {
  return async (state) => {
    await sources.refreshSkills()
    const skillsListing = sources.skills.skillsPromptLines().join('\n')
    const todoText = await todoListText(sources.store, state.sessionId)
    return buildRecoveryContextBlock({
      recentFilePaths: state.recentFilePaths,
      todoText,
      skillsListing,
    })
  }
}

/** One `- [status] content` line per stored todo item; '' when the list is empty. */
async function todoListText(store: StorePort, sessionId: string): Promise<string> {
  const stored = await store.get(`${TODO_STORE_KEY_PREFIX}${sessionId}`)
  // C26〔2026-12-04 补〕: the todo tool stores an `{ items, updatedAt }`
  // envelope (the `updatedAt` feeds the R39 cadence); pre-C26 values were a
  // bare array — both shapes carry the same items.
  const items = Array.isArray(stored)
    ? stored
    : typeof stored === 'object' && stored !== null && Array.isArray((stored as { items?: unknown }).items)
      ? (stored as { items: unknown[] }).items
      : []
  const lines: string[] = []
  for (const entry of items) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const record = entry as { content?: unknown; status?: unknown }
    if (typeof record.content !== 'string' || record.content === '') continue
    const status = typeof record.status === 'string' ? record.status : 'pending'
    lines.push(`- [${status}] ${record.content}`)
  }
  return lines.join('\n')
}
