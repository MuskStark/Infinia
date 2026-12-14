/*
 * PlanToggle presentation (card U-B, 2026-12-14): the toggle is a top-bar
 * entry like its siblings — Cherry ConversationTopBarPortal geometry (28px
 * high, 6px side padding) with a 12px medium label. Inactive is a borderless
 * ghost (transparent, --bg-hover on hover, --text-2 label rising to --text);
 * active keeps the --accent-soft wash with accent text and no border. The
 * click flow (PATCH {mode}) is covered by SessionControls.test.tsx.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { PlanToggle } from './PlanToggle.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

function setup(value: 'default' | 'plan'): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  render(<PlanToggle value={value} onChange={onChange} />)
  return { onChange }
}

describe('PlanToggle', () => {
  it('renders the inactive state as a borderless ghost entry (card U-B)', () => {
    setup('default')
    const toggle = screen.getByRole('button', { name: '计划模式' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(toggle.className).toContain('h-[28px]')
    expect(toggle.className).toContain('px-1.5')
    expect(toggle.className).toContain('font-medium')
    expect(toggle.className).toContain('bg-transparent')
    expect(toggle.className).toContain('hover:bg-[color:var(--bg-hover)]')
    expect(toggle.className).toContain('text-[color:var(--text-2)]')
    expect(toggle.className).toContain('hover:text-[color:var(--text)]')
    // No border, and the old subtle wash is gone for the --bg-hover hover.
    expect(toggle.className).not.toContain('--border')
    expect(toggle.className).not.toContain('--bg-subtle')
  })

  it('renders the active state with the accent wash and accent text, no border (card U-B)', () => {
    setup('plan')
    const toggle = screen.getByRole('button', { name: '计划模式' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.className).toContain('bg-[color:var(--accent-soft)]')
    expect(toggle.className).toContain('text-[color:var(--accent)]')
    expect(toggle.className).not.toContain('--border')
  })
})
