// Card W-E acceptance, field half (specs/web R164; Cherry `ResourceList.Search`,
// `ResourceList.tsx:129-146` — measurements only): the field is a relative
// wrapper with a 12px magnifier glyph absolutely centred at left-2 in --text-3
// and a bordered subtle-fill 32px input with the house focus ring, placeholder
// 「搜索会话」/ "Search sessions", controlled from SessionSidebar's lifted state.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../i18n/index.js'
import { SessionSearch } from './SessionSearch.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('SessionSearch anatomy (R164 / E287)', () => {
  it('renders data-part="session-search" with the placeholder and a 12px glyph slot', () => {
    render(<SessionSearch query="" onChange={vi.fn()} />)
    const input = document.querySelector('[data-part="session-search"]') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(input.getAttribute('placeholder')).toBe('搜索会话')
    expect(input.getAttribute('type')).toBe('text')
    // The glyph slot: 12px magnifier, absolutely centred at left-2, --text-3.
    const glyph = document.querySelector('[data-part="session-search-glyph"]')
    expect(glyph).not.toBeNull()
    expect(glyph?.className).toContain('absolute')
    expect(glyph?.className).toContain('top-1/2')
    expect(glyph?.className).toContain('left-2')
    expect(glyph?.className).toContain('-translate-y-1/2')
    expect(glyph?.className).toContain('pointer-events-none')
    expect(glyph?.className).toContain('text-[color:var(--text-3)]')
    expect(glyph?.className).toContain('[&_svg]:h-3')
    expect(glyph?.className).toContain('[&_svg]:w-3')
    expect(glyph?.querySelector('svg')).not.toBeNull()
  })

  it('carries the Cherry-measured class anatomy on the input', () => {
    render(<SessionSearch query="" onChange={vi.fn()} />)
    const input = document.querySelector('[data-part="session-search"]') as HTMLElement
    for (const token of [
      'h-8',
      'w-full',
      'rounded-lg',
      'border',
      'border-[color:var(--border-strong)]',
      'bg-[color:var(--bg-subtle)]',
      'pr-2',
      'pl-7',
      'text-[length:var(--fs-13)]',
      'focus-visible:shadow-[var(--focus)]',
      'focus-visible:outline-none',
    ]) {
      expect(input.className).toContain(token)
    }
  })

  it('is controlled: the value renders and each keystroke reports the whole new query', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SessionSearch query="" onChange={onChange} />)
    const input = document.querySelector('[data-part="session-search"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '部署' } })
    expect(onChange).toHaveBeenCalledWith('部署')
    // The lifted state comes back down; the input shows exactly it.
    rerender(<SessionSearch query="部署" onChange={onChange} />)
    expect((document.querySelector('[data-part="session-search"]') as HTMLInputElement).value).toBe('部署')
  })
})
