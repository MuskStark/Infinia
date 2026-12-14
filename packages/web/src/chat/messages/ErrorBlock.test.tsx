// Card U9 / specs/web R98 acceptance, restyled by card U-C (Cherry
// blocks/ErrorBlock.tsx:329-402): the card is an 8px-rounded transparent
// card with a 3px danger left stripe, the warning triangle, the 13px medium
// 响应中断 title and the server's developer message verbatim (the R11
// policy) clamped to three lines at a 23px indent; the WHOLE card is the
// button that folds open the full message plus code, and the 详情 label
// carries a 14px right-chevron icon. The through-MessageList wiring lives
// in errorFrame.test.tsx; this file pins the card's own anatomy.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { ErrorBlock } from './ErrorBlock.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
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
})
