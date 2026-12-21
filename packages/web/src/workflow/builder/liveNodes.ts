/*
 * Rebuilding the canvas's controlled node objects from the document
 * projection (ui-workflow R33a〔2026-12-21 真机修正〕). `CanvasStage` re-derives
 * its nodes whenever the document or the selection changes; the rebuild must
 * carry over what belongs to the LIVE canvas state and not to the document:
 *
 * - `position` — a drag in progress or just finished,
 * - `selected` — the stage's own selection,
 * - `measured` — the size ReactFlow measured and wrote back through
 *   `onNodesChange`. xyflow reads `measured` off the controlled node on every
 *   adoption, and re-observes a node's element only when that element
 *   changes: drop `measured` here and the node stays "unmeasured" for good,
 *   so a queued `fitView` never runs. That is exactly how 「适应视图」 came
 *   to do nothing in the real app while every jsdom test passed (the test
 *   harness's measuring observer stub hid it).
 *
 * Pure — returns new objects, never mutates its inputs.
 */
import type { CanvasNode } from '../canvas/adapter.js'

export function syncCanvasNodes(
  projected: readonly CanvasNode[],
  live: readonly CanvasNode[],
  selectedNodeIds: ReadonlySet<string>,
): CanvasNode[] {
  const previous = new Map(live.map((node) => [node.id, node]))
  return projected.map((node) => {
    const current = previous.get(node.id)
    if (current === undefined) return { ...node, selected: selectedNodeIds.has(node.id) }
    return {
      ...node,
      position: current.position,
      selected: selectedNodeIds.has(node.id),
      ...(current.measured === undefined ? {} : { measured: current.measured }),
    }
  })
}
