// Card W-F (specs/web R163 · E286 / specs/http R46): the drop half of the
// drag state machine over the REAL sidebar — the drop PATCHes ONCE with
// R163's order value (midpoint of the neighbours, ±1000 at the ordered
// edges, (index+1)*1000 into an all-never-ordered list), is rejected across
// the pinned/project boundaries and outside the scroller, invalidates the
// sessions list on settle, rolls back with the save-failure toast on a
// failed PATCH, is disabled while the search filter is active (a filtered
// list is not the real order), and the keyboard equivalent (Ctrl/⌘+Arrow)
// persists through the same seam. The activation half and the shared
// harness: useSessionDragReorder.test.tsx / sessionDragHarness.tsx.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../i18n/index.js'
import {
  dragTo,
  makeSession,
  orderedFixture,
  PROJECT_A,
  PROJECT_B,
  renderDragSidebar,
  resetDragFixtures,
  rowOf,
  stackRects,
  typeQuery,
} from './sessionDragHarness.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetDragFixtures()
})

afterEach(cleanup)

describe('drop + persist (E286 / R46)', () => {
  it('dropping between U2(5) and U1(10) PATCHes once with {order: 7.5} and invalidates the list', async () => {
    const sessions = orderedFixture()
    const { update, list } = renderDragSidebar(sessions)
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    dragTo(rowOf('A'), 80, [70, 30])
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[0]).toBe(sessions[2]?.id)
    expect(update.mock.calls[0]?.[1]).toEqual({ order: 7.5 })
    await waitFor(() => {
      expect(list).toHaveBeenCalled()
    })
  })

  it('dropping at the top of an ordered list PATCHes first − 1000', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    // Above U2's midpoint (16): the top edge of the ordered candidates.
    dragTo(rowOf('A'), 80, [70, 8])
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]).toEqual({ order: 5 - 1000 })
  })

  it('dropping into an all-never-ordered list PATCHes (index + 1) * 1000 (E286)', () => {
    const a = makeSession({ title: 'A', projectId: 'p_a', updatedAt: '2026-12-15T09:00:00Z' })
    const b = makeSession({ title: 'B', projectId: 'p_a', updatedAt: '2026-12-15T08:00:00Z' })
    const c = makeSession({ title: 'C', projectId: 'p_a', updatedAt: '2026-12-15T07:00:00Z' })
    const { update } = renderDragSidebar([a, b, c])
    stackRects([
      ['A', 0],
      ['B', 32],
      ['C', 64],
    ])
    // C dragged above B: insertion index 1 of the candidates [A, B] → 2000.
    dragTo(rowOf('C'), 80, [70, 30])
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]).toEqual({ order: 2000 })
  })

  it('a drop attempt across the pinned boundary is rejected: no PATCH, no caret', () => {
    const p = makeSession({ title: 'P', projectId: 'p_a', pinned: true, updatedAt: '2026-12-15T09:00:00Z' })
    const a = makeSession({ title: 'A', projectId: 'p_a', updatedAt: '2026-12-15T08:00:00Z' })
    const { update } = renderDragSidebar([p, a])
    stackRects([
      ['P', 0],
      ['A', 32],
    ])
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 48 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 40 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 16 })
    // Over the pinned row: no insertion caret, non-candidates do not react.
    expect(document.querySelector('[data-part="session-drag-caret"]')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 16 })
    expect(update).not.toHaveBeenCalled()
    expect(row.getAttribute('data-dragging')).toBeNull()
  })

  it('a drop attempt across project groups is rejected: no PATCH (E286 ③)', () => {
    const a = makeSession({ title: 'A', projectId: 'p_a', updatedAt: '2026-12-15T09:00:00Z' })
    const x = makeSession({ title: 'X', projectId: 'p_b', updatedAt: '2026-12-15T08:00:00Z' })
    const { update } = renderDragSidebar([a, x], { projects: [PROJECT_A(), PROJECT_B()] })
    stackRects([
      ['A', 0],
      ['X', 200],
    ])
    dragTo(rowOf('A'), 16, [10, 216])
    expect(update).not.toHaveBeenCalled()
  })

  it('a drop outside the scroller is rejected: no PATCH', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    dragTo(rowOf('A'), 80, [70, 600])
    expect(update).not.toHaveBeenCalled()
  })

  it('a failed PATCH leaves the order unchanged, fires the save-failure toast and clears data-dragging', async () => {
    const { update } = renderDragSidebar(orderedFixture(), { updateResult: Promise.reject(new Error('boom')) })
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    dragTo(row, 80, [70, 30])
    expect(update).toHaveBeenCalledTimes(1)
    expect(row.getAttribute('data-dragging')).toBeNull()
    await waitFor(() => {
      expect(screen.getByText('保存失败，请重试。')).toBeTruthy()
    })
    // The visible row order is unchanged (the list is prop-driven here and
    // the optimistic cache fold rolled back — see sessionOrder.test.tsx).
    expect(screen.getByText('U2').compareDocumentPosition(screen.getByText('U1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('while the search filter is active the rows simply do not drag (dispatcher decision)', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    typeQuery('A')
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 40 })
    expect(row.getAttribute('data-dragging')).toBeNull()
    expect(document.querySelector('[data-part="session-drag-caret"]')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 40 })
    expect(update).not.toHaveBeenCalled()
  })
})

describe('keyboard reorder (dispatcher decision 3)', () => {
  it('Ctrl+ArrowUp moves the focused row one place within its group and persists like a drop', () => {
    const sessions = orderedFixture()
    const { update } = renderDragSidebar(sessions)
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('U1')
    row.focus()
    fireEvent.keyDown(row, { key: 'ArrowUp', ctrlKey: true })
    expect(update).toHaveBeenCalledTimes(1)
    // Insert before U2(5): the top edge of an ordered list = 5 − 1000.
    expect(update.mock.calls[0]?.[0]).toBe(sessions[1]?.id)
    expect(update.mock.calls[0]?.[1]).toEqual({ order: -995 })
  })

  it('⌘+ArrowDown moves the focused row down one place within its group', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('U1')
    row.focus()
    fireEvent.keyDown(row, { key: 'ArrowDown', metaKey: true })
    expect(update).toHaveBeenCalledTimes(1)
    // Insert after A (never ordered): the row becomes the ordered tier's last
    // row — the last ordered candidate's value + 1000 (U2 carries 5).
    expect(update.mock.calls[0]?.[1]).toEqual({ order: 1005 })
  })

  it('the edges of the group refuse the move: no PATCH', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const first = rowOf('U2')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowUp', ctrlKey: true })
    const last = rowOf('A')
    last.focus()
    fireEvent.keyDown(last, { key: 'ArrowDown', ctrlKey: true })
    expect(update).not.toHaveBeenCalled()
  })

  it('a filter-active sidebar ignores the keyboard reorder too', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    typeQuery('U1')
    const row = rowOf('U1')
    row.focus()
    fireEvent.keyDown(row, { key: 'ArrowUp', ctrlKey: true })
    expect(update).not.toHaveBeenCalled()
  })
})

describe('the hover card cannot open during or right after a drag (dispatcher decision 2)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** The row's title span (the preview trigger W-E wrapped). */
  function titleOf(title: string): HTMLElement {
    return screen.getByText(title, { selector: '[data-part="session-preview-trigger"]' }) as HTMLElement
  }

  it('while a drag is in progress, hovering another row opens no card', async () => {
    renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 70 })
    expect(row.getAttribute('data-dragging')).toBe('true')
    fireEvent.pointerEnter(titleOf('U1'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(document.querySelector('[data-part="session-preview-card"]')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 70 })
  })

  it('right after a drag the card stays closed, then the gate releases', async () => {
    renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    dragTo(rowOf('A'), 80, [70, 600])
    fireEvent.pointerEnter(titleOf('U1'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(document.querySelector('[data-part="session-preview-card"]')).toBeNull()
    // The gate is finite: past the latch the normal hover behaviour returns.
    fireEvent.pointerLeave(titleOf('U1'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    fireEvent.pointerEnter(titleOf('U1'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(document.querySelector('[data-part="session-preview-card"]')).not.toBeNull()
  })
})
