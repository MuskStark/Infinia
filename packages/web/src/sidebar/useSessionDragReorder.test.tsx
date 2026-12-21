// Card W-F (specs/web R163 · E286): the pointer drag state machine over the
// REAL sidebar — activation at Cherry's thresholds (mouse/pen ≥8px distance,
// touch 250ms hold with 5px tolerance) and the excluded zones (`data-no-dnd`:
// the pin slot, the rename editor; a rename active anywhere disables the
// list), a click under the threshold stays a click, and an active drag never
// selects (the post-drag click is suppressed). The drop/persist and keyboard
// halves live in sessionDragDrop.test.tsx; the shared harness in
// sessionDragHarness.tsx.
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../i18n/index.js'
import {
  dragTo,
  orderedFixture,
  renderDragSidebar,
  resetDragFixtures,
  rowOf,
  stackRects,
} from './sessionDragHarness.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetDragFixtures()
})

afterEach(cleanup)

describe('drag activation (R163 · Cherry thresholds)', () => {
  it('a ≥8px press-move activates: the row carries data-dragging and follows the pointer', () => {
    const { view } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 70 })
    expect(row.getAttribute('data-dragging')).toBe('true')
    expect(row.style.transform).toContain('translateY')
    expect(row.className).toContain('transition-none')
    // The insertion caret marks the drop point: below U1's midpoint the caret
    // rides U1's lower edge (the drop would insert after U1).
    const caret = document.querySelector('[data-part="session-drag-caret"]')
    expect(caret?.getAttribute('data-caret-edge')).toBe('below')
    expect(rowOf('U1').contains(caret as Node)).toBe(true)
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 70 })
    expect(row.getAttribute('data-dragging')).toBeNull()
    expect(view).toBeTruthy()
  })

  it('a click under 8px stays a click: selection fires, no drag, no PATCH', () => {
    const sessions = orderedFixture()
    const { onSelect, update } = renderDragSidebar(sessions)
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 74 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 74 })
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith(sessions[2]?.id)
    expect(row.getAttribute('data-dragging')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('an active drag never selects: the post-drag click is suppressed', () => {
    const { onSelect, update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    // The release lands OUTSIDE the scroller: no insertion point, no drop —
    // and the click that would follow the gesture must not select either.
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 70 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 600 })
    fireEvent.click(row)
    expect(onSelect).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(row.getAttribute('data-dragging')).toBeNull()
  })

  it('a press on the pin slot never starts a drag (data-no-dnd)', () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    expect(document.querySelector('[data-part="session-row-actions"]')?.getAttribute('data-no-dnd')).toBe('true')
    const pin = rowOf('U2').querySelector('[data-part="session-pin"]') as HTMLElement
    fireEvent.pointerDown(pin, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 240, clientY: 16 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 200 })
    expect(document.querySelector('[data-dragging="true"]')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('a press on the rename editor never starts a drag, and a rename disables drags list-wide', async () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    fireEvent.contextMenu(rowOf('A'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const editor = document.querySelector('[data-renaming="true"]') as HTMLElement
    expect(editor?.getAttribute('data-no-dnd')).toBe('true')
    const input = editor.querySelector('input') as HTMLElement
    fireEvent.pointerDown(input, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 200 })
    expect(document.querySelector('[data-dragging="true"]')).toBeNull()
    // List-wide (Cherry #18700): a press on ANOTHER row does not drag either.
    fireEvent.pointerDown(rowOf('U2'), { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 16 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 200 })
    expect(document.querySelector('[data-dragging="true"]')).toBeNull()
    expect(update).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Escape' })
  })

  it('a non-primary button never arms the gesture', () => {
    renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    fireEvent.pointerDown(rowOf('A'), { button: 2, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 200 })
    expect(document.querySelector('[data-dragging="true"]')).toBeNull()
  })
})

describe('touch activation (250ms hold, 5px tolerance)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a 250ms hold with movement within the tolerance activates the drag', async () => {
    renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 80 })
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 102, clientY: 82 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })
    expect(row.getAttribute('data-dragging')).toBe('true')
    fireEvent.pointerUp(window, { pointerId: 7, clientX: 102, clientY: 82 })
  })

  it('a move beyond the 5px tolerance before the hold is a scroll, not a drag', async () => {
    const { update } = renderDragSidebar(orderedFixture())
    stackRects([
      ['U2', 0],
      ['U1', 32],
      ['A', 64],
    ])
    const row = rowOf('A')
    fireEvent.pointerDown(row, { button: 0, pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 80 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 100, clientY: 73 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(row.getAttribute('data-dragging')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 7, clientX: 100, clientY: 73 })
    expect(update).not.toHaveBeenCalled()
  })
})
