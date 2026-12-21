/*
 * The 清除上下文 context boundary (specs/web R159, card V-G; Cherry
 * `frame/MessageFrame.tsx` clear-context-divider): where a
 * `context.compacted` frame entered the timeline the transcript draws a
 * dashed hairline either side of the centred label. Cherry's row clicks to
 * start a new context — this repository has no new-context action or route,
 * so ours is a plain, non-interactive marker (no role, no tabIndex, no
 * click handler); the compaction notice above the composer keeps coexisting
 * with it. The file also carries the list's interleaving helper:
 * `groupTimeline` folds a boundary into no row, so MessageList walks the
 * timeline once more beside the groups to place the marker between the
 * right frames.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { SessionView } from '@infinia/v2-client'

import type { TimelineGroup } from './turnGroups.js'

export function ContextBoundaryRow(): ReactNode {
  const { t } = useTranslation()
  return (
    // 16px vertical spacing as PADDING (dispatcher item B, specs/web R165 ·
    // E288; Cherry drew it as my-4 margins): the virtualiser measures rows
    // with offsetHeight, which excludes margins — above the threshold the
    // spacing around the boundary would collapse. Padding keeps the same
    // 16px above and below inside the measured box, so virtualised and
    // plain lists look identical. The column's own padding owns the
    // horizontal inset; 13px secondary text (Cherry uses text-sm).
    <div
      data-part="context-boundary"
      className="flex w-full items-center gap-2 py-4 text-[13px] text-[color:var(--text-3)]"
    >
      <hr className="min-w-0 flex-1 border-t border-dashed border-[color:var(--border)]" />
      <span className="shrink-0">{t('app.chat.messages.newContext')}</span>
      <hr className="min-w-0 flex-1 border-t border-dashed border-[color:var(--border)]" />
    </div>
  )
}

/** One node of the interleaved transcript walk (see the header note). */
export type TimelineNode =
  | { kind: 'group'; index: number; group: TimelineGroup }
  | { kind: 'context-boundary'; index: number }

/**
 * Correlates `groupTimeline`'s groups with the timeline they folded, so the
 * list can emit a boundary marker at the entry's own position. The walk
 * mirrors `groupTimeline`'s state machine exactly — a turn slot opens at
 * every user message (and at the first entry before any user message); its
 * group node is pushed at the first entry that joins it, at the next user
 * message, or at the end, whichever comes first — so every group node keeps
 * its original index and order, and a boundary splits nothing.
 */
export function interleaveTimelineNodes(view: SessionView, groups: readonly TimelineGroup[]): TimelineNode[] {
  const nodes: TimelineNode[] = []
  let groupIndex = 0
  let slotOpen = false
  let slotPushed = true
  for (let index = 0; index < view.timeline.length; index += 1) {
    const entry = view.timeline[index]
    if (entry === undefined) break
    if (entry.kind === 'user-message') {
      // flush(): the previous turn's slot ends here — push its node if no
      // entry ever joined it.
      if (slotOpen && !slotPushed) {
        nodes.push({ kind: 'group', index: groupIndex, group: groups[groupIndex]! })
        groupIndex += 1
      }
      nodes.push({ kind: 'group', index: groupIndex, group: groups[groupIndex]! })
      groupIndex += 1
      slotOpen = true
      slotPushed = false
      continue
    }
    if (!slotOpen) {
      // Entries before the first user message (history replay edge) open
      // the anonymous group and are its first rows at once.
      nodes.push({ kind: 'group', index: groupIndex, group: groups[groupIndex]! })
      groupIndex += 1
      slotOpen = true
      slotPushed = true
    }
    if (entry.kind === 'context-boundary') {
      nodes.push({ kind: 'context-boundary', index })
      continue
    }
    if (!slotPushed) {
      nodes.push({ kind: 'group', index: groupIndex, group: groups[groupIndex]! })
      groupIndex += 1
      slotPushed = true
    }
  }
  // The final flush: a turn that ends with nothing after its user message
  // (or with only a boundary) still owns its group node.
  if (slotOpen && !slotPushed) {
    nodes.push({ kind: 'group', index: groupIndex, group: groups[groupIndex]! })
  }
  return nodes
}
