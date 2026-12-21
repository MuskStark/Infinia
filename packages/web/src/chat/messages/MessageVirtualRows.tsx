/*
 * The transcript's row matrix (card W-B, specs/web R165 · E288; Cherry
 * MessageVirtualList.tsx — AGPL-3.0 read-only reference, parameters only).
 * Below the 60-node threshold this renders every node in order — exactly the
 * pre-virtualisation DOM, with no virtualizer presence (E288's short-list
 * exception). Above it, the mounted window renders as absolutely positioned
 * rows (TanStack's dynamic-measurement recipe) inside a sized block: each
 * wrapper carries `data-index` for `measureElement` and the row's own
 * data-part element inside, so the anchor rail's `[data-part]` queries under
 * the list root keep finding the mounted rows (R151 ②). The per-node render
 * callback is injected by MessageList (the frame renderer stays there); this
 * file owns only the row matrix and the node-key contract.
 */
import type { ReactNode } from 'react'

import type { TimelineNode } from './ContextBoundaryRow.js'
import type { RowVirtualiser } from './useRowVirtualizer.js'

/**
 * The stable key of one timeline node — both the React key of the row
 * (`user-message:<turnId>` / `assistant-frame:<index>:<turnId>` /
 * `context-boundary:<index>`) and the virtualizer's `getItemKey` (R165), so
 * a remount keeps the dynamic measurement cache honest.
 */
export function timelineNodeKey(node: TimelineNode): string {
  if (node.kind === 'context-boundary') return `context-boundary:${node.index}`
  if (node.group.kind === 'user') return `user-message:${node.group.entry.turnId}`
  return `assistant-frame:${node.index}:${node.group.turnId}`
}

export interface MessageVirtualRowsProps {
  /** The interleaved transcript walk (ContextBoundaryRow.tsx). */
  timelineNodes: readonly TimelineNode[]
  /**
   * Renders one timeline node; null = the node draws nothing (an empty
   * frame). Injected by MessageList, which owns the frame renderer.
   */
  renderNode: (node: TimelineNode, firstInList: boolean) => ReactNode
  /** Index of the first node that draws a row (the rhythm-class exemption). */
  firstIndex: number
  /** Null below the threshold (R165's short-list exception). */
  rows: RowVirtualiser | null
}

export function MessageVirtualRows({
  timelineNodes,
  renderNode,
  firstIndex,
  rows,
}: MessageVirtualRowsProps): ReactNode {
  const layout = rows
  const virtualiser = layout?.virtualiser ?? null
  if (layout === null || virtualiser === null) {
    // Short list: every node renders in order, exactly the pre-virtualisation DOM.
    return <>{timelineNodes.map((node, index) => renderNode(node, index === firstIndex))}</>
  }
  return (
    // The sized block of TanStack's dynamic recipe; the root keeps its own
    // R127 ① paddings around it. `position: relative` stays here so the
    // floating R156 button layer keeps escaping to the chat stage wrapper.
    <div
      data-part="message-virtual-rows"
      style={{ position: 'relative', height: `${layout.rowsHeightPx}px` }}
    >
      {virtualiser.getVirtualItems().map((virtualRow) => {
        const node = timelineNodes[virtualRow.index]
        if (node === undefined) return null
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualiser.measureElement}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualRow.start - layout.scrollMarginPx}px)`,
            }}
          >
            {renderNode(node, virtualRow.index === firstIndex)}
          </div>
        )
      })}
    </div>
  )
}
