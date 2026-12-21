import { describe, expect, it } from 'vitest'

import type { CanvasNode } from '../canvas/adapter.js'
import { syncCanvasNodes } from './liveNodes.js'

/**
 * Rebuilding the controlled nodes (ui-workflow R33a): the live position, the
 * selection and — the defect this pins — the measured size survive a
 * document re-projection.
 */

function node(id: string, extra: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id,
    type: 'workflow',
    position: { x: 0, y: 0 },
    data: { node: { id, type: 'note', text: id }, index: 0 },
    ...extra,
  } as CanvasNode
}

describe('syncCanvasNodes', () => {
  it('keeps the measured size xyflow wrote back to the live node', () => {
    const live = [node('a', { measured: { width: 240, height: 76 } })]
    const next = syncCanvasNodes([node('a')], live, new Set())
    expect(next[0]?.measured).toEqual({ width: 240, height: 76 })
  })

  it('keeps the live position and takes the selection from the stage', () => {
    const live = [node('a', { position: { x: 900, y: 300 }, selected: true }), node('b', { selected: true })]
    const next = syncCanvasNodes([node('a'), node('b')], live, new Set(['b']))
    expect(next.map((entry) => entry.position)).toEqual([{ x: 900, y: 300 }, { x: 0, y: 0 }])
    expect(next.map((entry) => entry.selected)).toEqual([false, true])
  })

  it('adds a node the projection introduced and drops one it removed', () => {
    const next = syncCanvasNodes([node('a'), node('c')], [node('a'), node('b')], new Set(['c']))
    expect(next.map((entry) => entry.id)).toEqual(['a', 'c'])
    expect(next[1]?.selected).toBe(true)
    expect(next[1]?.measured).toBeUndefined()
  })

  it('never mutates the live or projected nodes', () => {
    const projected = [node('a')]
    const live = [node('a', { position: { x: 5, y: 6 }, measured: { width: 1, height: 2 } })]
    const before = JSON.stringify({ projected, live })
    syncCanvasNodes(projected, live, new Set())
    expect(JSON.stringify({ projected, live })).toBe(before)
  })
})
