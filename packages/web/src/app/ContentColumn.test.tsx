import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ContentColumn } from './ContentColumn.js'

// The package's vitest setup does not auto-unmount, so the counts below see one tree.
afterEach(cleanup)

const classOf = (selector: string): string => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no element for ${selector}`)
  return element.getAttribute('class') ?? ''
}

const has = (className: string, token: string): boolean => className.split(/\s+/).includes(token)

describe('ContentColumn (specs/web R128 ② / R129)', () => {
  it('is the scroll container and the query container, with the padding layer and a centred 768px column', () => {
    render(<ContentColumn data-part="settings-column">body</ContentColumn>)
    const root = classOf('[data-part="settings-column"]')
    for (const token of ['@container', 'overflow-y-auto', 'flex-1', 'min-h-0', 'min-w-0']) {
      expect(has(root, token), token).toBe(true)
    }
    const pad = classOf('[data-part="settings-column"] > div')
    for (const token of ['px-4', 'py-5', '@2xl:px-8', '@2xl:py-7']) {
      expect(has(pad, token), token).toBe(true)
    }
    const column = classOf('[data-part="settings-column"] > div > div')
    for (const token of ['mx-auto', 'w-full', 'max-w-3xl']) {
      expect(has(column, token), token).toBe(true)
    }
    expect(has(column, 'max-w-5xl')).toBe(false)
    expect(has(column, 'gap-7')).toBe(false)
    expect(screen.getByText('body')).toBeTruthy()
  })

  it('widens to 1024px, fills the row, and spaces cards 28px apart on request', () => {
    const { container, unmount } = render(<ContentColumn width="wide" gap="cards" data-testid="wide" />)
    const wide = container.querySelector('[data-testid="wide"] > div > div')?.getAttribute('class') ?? ''
    expect(has(wide, 'max-w-5xl')).toBe(true)
    expect(has(wide, 'max-w-3xl')).toBe(false)
    expect(has(wide, 'gap-7')).toBe(true)
    unmount()

    const filled = render(<ContentColumn width="fill" data-testid="fill" />).container
    const fill = filled.querySelector('[data-testid="fill"] > div > div')?.getAttribute('class') ?? ''
    expect(has(fill, 'max-w-none')).toBe(true)
    expect(has(fill, 'max-w-3xl')).toBe(false)
    expect(has(fill, 'max-w-5xl')).toBe(false)
  })

  it('carries the route-root marker a main-window page passes, instead of its own', () => {
    render(<ContentColumn data-part="page-scroll" data-page="schedules" />)
    expect(document.querySelectorAll('[data-part="page-scroll"]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-part="content-column"]')).toHaveLength(0)
    expect(document.querySelector('[data-page="schedules"]')).not.toBeNull()
  })

  it('lets a page that owns its scroll regions clip instead of scrolling', () => {
    render(<ContentColumn scroll={false} data-testid="clipped" />)
    const root = document.querySelector('[data-testid="clipped"]')
    expect(root).not.toBeNull()
    expect(has(root?.getAttribute('class') ?? '', 'overflow-hidden')).toBe(true)
    expect(has(root?.getAttribute('class') ?? '', 'overflow-y-auto')).toBe(false)
    // The bounded height reaches the page's own scroller through both layers.
    for (const selector of ['[data-testid="clipped"] > div', '[data-testid="clipped"] > div > div']) {
      expect(has(classOf(selector), 'min-h-0'), selector).toBe(true)
    }
  })
})
