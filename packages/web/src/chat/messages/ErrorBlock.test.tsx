// Card U9 / specs/web R98 acceptance, restyled by card U-C (Cherry
// blocks/ErrorBlock.tsx:329-402): the card is an 8px-rounded transparent
// card with a 3px danger left stripe, the warning triangle, the 13px medium
// 响应中断 title and the server's developer message verbatim (the R11
// policy) clamped to three lines at a 23px indent; the WHOLE card is the
// button that folds open the full message plus code, and the 详情 label
// carries a 14px right-chevron icon. The through-MessageList wiring lives
// in errorFrame.test.tsx; this file pins the card's own anatomy.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { ErrorBlock } from './ErrorBlock.js'
import { dismissTurnError, isTurnErrorDismissed, resetForTests } from './dismissedErrors.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetForTests()
})

afterEach(cleanup)

describe('ErrorBlock (specs/web R98, card U-C anatomy)', () => {
  it('renders the title, the verbatim detail line and the hidden detail fold', () => {
    render(
      <ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'plan mode: only read-only tools are allowed' }} />,
    )
    expect(screen.getByText('响应中断')).toBeTruthy()
    expect(document.querySelector('[data-part="error-summary"]')?.textContent).toBe(
      'plan mode: only read-only tools are allowed',
    )
    expect(document.querySelector('[data-part="error-detail"]')).toBeNull()
    expect(document.querySelector('[data-part="error-card"] svg')).not.toBeNull()
    // The whole card is the button; collapsed until clicked.
    const card = document.querySelector('[data-part="error-card"]')
    expect(card?.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps the Cherry card anatomy: 8px radius, danger stripe, transparent fill, clamped summary', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    const card = document.querySelector('[data-part="error-card"]')
    if (card === null) throw new Error('error card missing')
    const className = card.className
    expect(className).toContain('rounded-[var(--r-sm)]')
    expect(className).toContain('border-l-[3px]')
    expect(className).toContain('border-l-[color:var(--danger)]')
    expect(className).toContain('bg-transparent')
    expect(className).toContain('px-3.5')
    expect(className).toContain('py-3')
    expect(className).toContain('my-2')
    // Title 13px medium weight; summary 12px, clamped to 3 lines, 23px indent.
    const title = document.querySelector('[data-part="error-title"]')
    expect(title?.className).toContain('font-medium')
    expect(title?.className).toContain('text-[length:var(--fs-13)]')
    const summary = document.querySelector('[data-part="error-summary"]')
    expect(summary?.className).toContain('text-[length:var(--fs-12)]')
    expect(summary?.className).toContain('line-clamp-3')
    expect(summary?.className).toContain('ml-[23px]')
    // The 详情 affordance rides a 14px right-chevron icon, not the rotated › glyph.
    const toggle = document.querySelector('[data-part="error-detail-toggle"]')
    expect(toggle?.textContent).toContain('详情')
    expect(toggle?.querySelector('svg')).not.toBeNull()
    expect(card.textContent).not.toContain('›')
  })

  it('clicking anywhere on the card opens the fold with the full message and the code', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    // The whole card is the button — one click on it opens the details.
    const card = screen.getByRole('button', { expanded: false })
    fireEvent.click(card)
    const detail = document.querySelector('[data-part="error-detail"]')
    expect(detail).not.toBeNull()
    expect(detail?.textContent).toContain('upstream 502')
    expect(detail?.textContent).toContain('UPSTREAM_FAILED')
    expect(document.querySelector('[data-part="error-card"]')?.getAttribute('aria-expanded')).toBe('true')
    // A second click folds it closed again.
    fireEvent.click(card)
    expect(document.querySelector('[data-part="error-detail"]')).toBeNull()
  })

  // Audit 1.7 (card V-C; Cherry blocks/ErrorBlock.tsx:397 — the 详情 label
  // is a card-as-button group-hover tone over the static muted colour).
  it('the 详情 label deepens on card hover via the group chain (audit 1.7)', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    const card = document.querySelector('[data-part="error-card"]')
    expect(card?.className).toContain('group')
    const toggle = document.querySelector('[data-part="error-detail-toggle"]')
    expect(toggle?.className).toContain('group-hover:text-[color:var(--text)]')
    expect(toggle?.className).toContain('text-[color:var(--text-3)]')
  })
})

describe('ErrorBlock (specs/web R160, card W-C — the house row pattern)', () => {
  it('the root is the div[role=button][tabindex=0] row keeping data-part, classes and aria-expanded', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    const card = document.querySelector('[data-part="error-card"]')
    if (card === null) throw new Error('error card missing')
    expect(card.tagName).toBe('DIV')
    expect(card.getAttribute('role')).toBe('button')
    expect(card.getAttribute('tabindex')).toBe('0')
    expect(card.getAttribute('aria-expanded')).toBe('false')
    // The card keeps its anatomy classes (R98/U-C) and gains `relative` so
    // the dismiss button's absolute corner anchors to the card.
    const className = card.className
    expect(className).toContain('group')
    expect(className).toContain('relative')
    expect(className).toContain('rounded-[var(--r-sm)]')
    expect(className).toContain('border-l-[3px]')
    expect(className).toContain('bg-transparent')
    expect(className).toContain('my-2')
  })

  it('Enter/Space toggle the detail only when the card itself is focused', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    const card = document.querySelector('[data-part="error-card"]')!
    // Focused-at-root: the toggle runs.
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(card.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(card, { key: ' ' })
    expect(card.getAttribute('aria-expanded')).toBe('false')
    // Keys bubbling from the dismiss button must NOT toggle (the SessionRow
    // `currentTarget !== target` guard).
    const dismiss = document.querySelector('[data-part="error-dismiss"]')!
    fireEvent.keyDown(dismiss, { key: 'Enter' })
    expect(card.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-part="error-detail"]')).toBeNull()
  })

  it('clicking the card body still toggles; clicking dismiss neither toggles nor bubbles', () => {
    const bubbled = vi.fn()
    render(
      <div onClick={bubbled}>
        <ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} sessionId="s_1" turnId="t_1" />
      </div>,
    )
    // Card body click opens the fold (unchanged behaviour).
    const card = document.querySelector('[data-part="error-card"]')!
    fireEvent.click(card)
    expect(card.getAttribute('aria-expanded')).toBe('true')
    expect(bubbled).toHaveBeenCalledTimes(1)
    // The dismiss button: stopPropagation — the card does not toggle, the
    // event does not leave the card, and the store records the dismissal.
    const dismiss = document.querySelector('[data-part="error-dismiss"]')
    if (dismiss === null) throw new Error('dismiss button missing')
    fireEvent.click(dismiss)
    expect(bubbled).toHaveBeenCalledTimes(1)
    expect(isTurnErrorDismissed('s_1', 't_1')).toBe(true)
    // The dismissed card stops rendering.
    expect(document.querySelector('[data-part="error-card"]')).toBeNull()
  })

  it('the dismiss button carries Cherry blocks/ErrorBlock.tsx:335-344 values', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    const dismiss = document.querySelector('[data-part="error-dismiss"]')
    if (dismiss === null) throw new Error('dismiss button missing')
    expect(dismiss.tagName).toBe('BUTTON')
    // 22px square at the card's top-right 8px corner (absolute top-2 right-2).
    const className = dismiss.className
    expect(className).toContain('absolute')
    expect(className).toContain('top-2')
    expect(className).toContain('right-2')
    expect(className).toContain('h-[22px]')
    expect(className).toContain('w-[22px]')
    // Hidden until the card is hovered or the button focused; the transition
    // honours motion-reduce.
    expect(className).toContain('opacity-0')
    expect(className).toContain('group-hover:opacity-100')
    expect(className).toContain('focus-visible:opacity-100')
    expect(className).toContain('transition-opacity')
    expect(className).toContain('motion-reduce:transition-none')
    // Hover: the translucent danger tint (color-mix 12% --danger) + red glyph.
    expect(className).toContain('hover:bg-[color:color-mix(in_srgb,var(--danger)_12%,transparent)]')
    expect(className).toContain('hover:text-[color:var(--danger)]')
    expect(className).not.toContain('hover:bg-[color:var(--bg-hover)]')
    // The X glyph is 14px (h-3.5 w-3.5) and drawn, not a text glyph.
    const glyph = dismiss.querySelector('svg')
    expect(glyph).not.toBeNull()
    expect(glyph?.getAttribute('class')).toContain('h-3.5')
    expect(glyph?.getAttribute('class')).toContain('w-3.5')
    expect(dismiss.textContent).not.toContain('×')
    // Accessible name and title reuse the generic 关闭/Close key.
    expect(dismiss.getAttribute('aria-label')).toBe('关闭')
    expect(dismiss.getAttribute('title')).toBe('关闭')
  })

  it('a dismissed (session, turn) renders no card and re-shows only after the memory clears', () => {
    dismissTurnError('s_1', 't_1')
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} sessionId="s_1" turnId="t_1" />)
    expect(document.querySelector('[data-part="error-card"]')).toBeNull()
    // Another turn of the same session still renders.
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'other turn' }} sessionId="s_1" turnId="t_2" />)
    expect(document.querySelectorAll('[data-part="error-card"]')).toHaveLength(1)
    // The in-memory set is the only hiding force: cleared → both render again.
    act(() => {
      resetForTests()
    })
    expect(document.querySelectorAll('[data-part="error-card"]')).toHaveLength(2)
  })

  it('a live dismissal through the store hides the mounted card (useSyncExternalStore)', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} sessionId="s_1" turnId="t_1" />)
    expect(document.querySelector('[data-part="error-card"]')).not.toBeNull()
    act(() => {
      dismissTurnError('s_1', 't_1')
    })
    expect(document.querySelector('[data-part="error-card"]')).toBeNull()
  })
})
