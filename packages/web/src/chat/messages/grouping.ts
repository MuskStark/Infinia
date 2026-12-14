// Settled-duration helpers for chat message parts (card F2.3): the view
// folds protocol envelopes into per-part timestamps; these read them back
// for the assistant header's status line. (The former per-message
// `groupParts`/`MessageGroup`/`firstLine` helpers are gone — the transcript
// groups by turn now, see turnGroups.ts, and the reasoning preview has its
// own module in thinkingPreview.ts.)
import type { MessagePart } from '@infinia/v2-client'

/**
 * Settled duration of one finished part, in milliseconds. The payload
 * `durationMs` of `message.completed` wins; otherwise the part's own
 * `startedAt`/`endedAt` envelope timestamps are used. Undefined while the
 * part is open or carries no timestamps (the UI then falls back to the
 * wall-clock timer measured on the client, cards F2.3/F2.5).
 */
export function settledMsOf(part: MessagePart): number | undefined {
  if (part.durationMs !== undefined) return part.durationMs
  if (part.startedAt !== undefined && part.endedAt !== undefined) {
    return Math.max(0, Date.parse(part.endedAt) - Date.parse(part.startedAt))
  }
  return undefined
}

/**
 * Total duration of a finished run of parts: the sum of their settled
 * durations (they run back-to-back — the text part opens as the reasoning
 * part closes). Undefined until every part carries a settled duration
 * (`durationMs` or its own `startedAt`/`endedAt` pair).
 */
export function messageTotalMs(parts: readonly MessagePart[]): number | undefined {
  if (parts.length === 0) return undefined
  let total = 0
  for (const part of parts) {
    const settled = settledMsOf(part)
    if (settled === undefined) return undefined
    total += settled
  }
  return total
}
