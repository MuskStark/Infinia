// Card U9 / specs/web R98 acceptance: the failure card renders the warning
// triangle, the bold 响应中断 title and the server's developer message
// verbatim (the R11 policy); the right-aligned 详情 › toggle folds open the
// full message plus code. The through-MessageList wiring lives in
// errorFrame.test.tsx; this file pins the card's own anatomy.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { ErrorBlock } from './ErrorBlock.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('ErrorBlock (specs/web R98)', () => {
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
    const toggle = document.querySelector('[data-part="error-detail-toggle"]')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
  })

  it('the 详情 toggle opens the fold with the full message and the code', () => {
    render(<ErrorBlock error={{ code: 'UPSTREAM_FAILED', message: 'upstream 502' }} />)
    // The chevron is aria-hidden, so the accessible name is just 详情.
    fireEvent.click(screen.getByRole('button', { name: '详情' }))
    const detail = document.querySelector('[data-part="error-detail"]')
    expect(detail).not.toBeNull()
    expect(detail?.textContent).toContain('upstream 502')
    expect(detail?.textContent).toContain('UPSTREAM_FAILED')
    expect(document.querySelector('[data-part="error-detail-toggle"]')?.getAttribute('aria-expanded')).toBe('true')
  })
})
