// Shared page container (card U19, specs/web/SPEC.md R118): every
// main-window route renders its content inside one PageScroll — the page's
// own scroll container — so the document never scrolls (Cherry Studio's
// structure: `body { overflow: hidden }` + one internal scroller per page,
// AGPL-3.0 read-only reference). Layout classes are asserted as strings (no
// CSS loads in jsdom — the settingsWindow.test.tsx pattern).
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { PageScroll } from './PageScroll.js'

afterEach(cleanup)

describe('PageScroll (card U19, R118)', () => {
  it('renders one scrollable page container with the shared classes', () => {
    render(
      <PageScroll data-page="schedules">
        <p>content</p>
      </PageScroll>,
    )
    const scroller = document.querySelector('[data-part="page-scroll"]')
    expect(scroller).not.toBeNull()
    expect(scroller?.getAttribute('data-page')).toBe('schedules')
    // Bounded by the shell (min-h-0 flex-1) and the page's only scroller.
    expect(scroller?.className).toContain('min-h-0')
    expect(scroller?.className).toContain('flex-1')
    expect(scroller?.className).toContain('overflow-y-auto')
    expect(scroller?.className).not.toContain('min-h-screen')
  })

  it('clip mode keeps internal-scroll pages bounded without a second scroller', () => {
    render(
      <PageScroll data-page="workflows" clip className="flex">
        <p>content</p>
      </PageScroll>,
    )
    const scroller = document.querySelector('[data-part="page-scroll"]')
    expect(scroller?.className).toContain('overflow-hidden')
    expect(scroller?.className).not.toContain('overflow-y-auto')
    // Extra classes land on the same element (page keeps its layout classes).
    expect(scroller?.className).toContain('flex')
    expect(scroller?.getAttribute('data-page')).toBe('workflows')
  })

  it('can render as main for placeholder pages', () => {
    render(
      <PageScroll as="main" data-page="page.store.title">
        <p>content</p>
      </PageScroll>,
    )
    expect(document.querySelector('main[data-part="page-scroll"]')).not.toBeNull()
  })
})
