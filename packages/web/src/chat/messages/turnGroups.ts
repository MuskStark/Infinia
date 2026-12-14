// Turn grouping of the chat transcript: the session timeline splits into
// one node per user message and ONE assistant turn group per following run
// of entries (Cherry Studio's message model — a turn renders as a single
// frame with ordered parts inside, not one bubble per timeline entry). The
// function is pure over the view, so the list can unit-test it without
// React; resolving part ids to parts stays the renderer's job.
import type { PartId, SessionView, UserMessageEntry } from '@infinia/v2-client'

/** One renderable row inside an assistant turn group, in arrival order. */
export type Row =
  /**
   * One or more consecutive `message` entries merged into a single content
   * segment; `partIds` covers every part of those entries in timeline order
   * (so the text of `m_1` and the reasoning of `m_2` of the same model reply
   * land in one segment). A tool run / approval / question between messages
   * starts a new segment.
   */
  | { kind: 'segment'; partIds: PartId[] }
  /** One run of consecutive activity entries (one ledger card). */
  | { kind: 'activity'; callIds: string[] }
  | { kind: 'approval'; approvalId: string }
  | { kind: 'question'; questionId: string }

/** One turn frame: every timeline entry from a user message to the next. */
export interface AssistantTurnGroup {
  kind: 'assistant'
  /** The owning user message's turn id; '' when the group precedes any user message (history replay). */
  turnId: string
  rows: Row[]
}

/** One node of the transcript: a user message or an assistant turn frame. */
export type TimelineGroup =
  | { kind: 'user'; entry: UserMessageEntry }
  | AssistantTurnGroup

/** Split the view's timeline into user nodes and assistant turn groups. */
export function groupTimeline(view: SessionView): TimelineGroup[] {
  const groups: TimelineGroup[] = []
  let turnId: string | null = null
  let rows: Row[] = []

  const flush = (): void => {
    if (turnId === null) return
    groups.push({ kind: 'assistant', turnId, rows })
    turnId = null
    rows = []
  }

  for (const entry of view.timeline) {
    if (entry.kind === 'user-message') {
      flush()
      groups.push({ kind: 'user', entry })
      turnId = entry.turnId
      rows = []
      continue
    }
    if (turnId === null) {
      // Entries before the first user message (history replay edge) still
      // form one group.
      turnId = ''
      rows = []
    }
    const last = rows[rows.length - 1]
    switch (entry.kind) {
      case 'message': {
        if (last !== undefined && last.kind === 'segment') last.partIds.push(...entry.partIds)
        else rows.push({ kind: 'segment', partIds: [...entry.partIds] })
        break
      }
      case 'activity': {
        if (last !== undefined && last.kind === 'activity') last.callIds.push(entry.callId)
        else rows.push({ kind: 'activity', callIds: [entry.callId] })
        break
      }
      case 'approval':
        rows.push({ kind: 'approval', approvalId: entry.approvalId })
        break
      case 'question':
        rows.push({ kind: 'question', questionId: entry.questionId })
        break
    }
  }
  flush()
  return groups
}
