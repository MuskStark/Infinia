// Card W-B: the hook's own contract, tested against a MOCKED virtualizer
// (jsdom has no layout): below the 60-node threshold the wrapper is inert
// (null, E288's short-list exception), above it exposes the virtualizer
// instance with R165's parameters, the sized-block height (totalSize −
// scrollMargin) and an R156 seam that drives scrollToIndex(last, align end).
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef, type ReactNode } from 'react'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'

import { ROW_ESTIMATE_PX, ROW_OVERSCAN, VIRTUALISE_THRESHOLD_NODES, useRowVirtualizer, type RowVirtualiser } from './useRowVirtualizer.js'

vi.mock('@tanstack/react-virtual', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-virtual')>()
  return { ...actual, useVirtualizer: vi.fn() }
})

const scrollToIndex = vi.fn()
// getTotalSize() is the rows' own span (62 × 160px) — the virtualizer keeps
// the scrollMargin out of it; the hook reports the margin separately.
const mockVirtualizer = {
  getTotalSize: () => 9920,
  scrollToIndex,
  getVirtualItems: () => [],
} as unknown as Virtualizer<HTMLElement, Element>

beforeEach(() => {
  vi.mocked(useVirtualizer).mockReturnValue(mockVirtualizer as unknown as ReturnType<typeof useVirtualizer>)
  scrollToIndex.mockClear()
})

afterEach(() => {
  vi.mocked(useVirtualizer).mockClear()
})

let captured: RowVirtualiser | null = null

function Harness({ count }: { count: number }): ReactNode {
  const listRef = useRef<HTMLDivElement | null>(null)
  captured = useRowVirtualizer(count, listRef, (index) => `node:${index}`)
  return (
    <div data-slot="messages">
      <div data-part="message-list" ref={listRef} />
    </div>
  )
}

describe('useRowVirtualizer', () => {
  it('stays inert at the threshold: no virtualizer exposure at 60 nodes (E288)', () => {
    render(<Harness count={VIRTUALISE_THRESHOLD_NODES} />)
    expect(captured).not.toBeNull()
    expect(captured?.virtualiser).toBeNull()
    expect(captured?.rowsHeightPx).toBe(0)
    expect(captured?.scrollToLastRow).toBeNull()
    expect(vi.mocked(useVirtualizer).mock.calls[0]?.[0]?.enabled).toBe(false)
  })

  it('activates above the threshold with the R165 parameters and the sized block', () => {
    render(<Harness count={VIRTUALISE_THRESHOLD_NODES + 1} />)
    const options = vi.mocked(useVirtualizer).mock.calls.at(-1)?.[0]
    expect(options?.count).toBe(VIRTUALISE_THRESHOLD_NODES + 1)
    expect(options?.overscan).toBe(ROW_OVERSCAN)
    expect(options?.estimateSize?.(0)).toBe(ROW_ESTIMATE_PX)
    expect(options?.enabled).toBe(true)
    expect(options?.getItemKey?.(3)).toBe('node:3')
    // jsdom rects are 0, so the margin is the rows block's own offset — the
    // list root's 6px top padding (R127 ①) — and the sized block is the
    // 62-row span getTotalSize() reports.
    expect(captured?.virtualiser).not.toBeNull()
    expect(captured?.scrollMarginPx).toBe(6)
    expect(captured?.rowsHeightPx).toBe(9920)
  })

  it('drives the R156 scroll-to-bottom through scrollToIndex of the last row', () => {
    render(<Harness count={VIRTUALISE_THRESHOLD_NODES + 5} />)
    const last = VIRTUALISE_THRESHOLD_NODES + 4
    captured?.scrollToLastRow?.()
    expect(scrollToIndex).toHaveBeenCalledWith(last, { align: 'end' })
  })
})
