/*
 * ReasoningPicker presentation (specs/web/SPEC.md R9, card W1): five levels
 * in the menu (跟随提供商 / 最低 / 低 / 中 / 高), the current one checked,
 * every choice fires onChange immediately (`null` = 跟随提供商), and the
 * disabled prop freezes the pill.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReasoningEffort } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { installMenuDomStubs, renderWithHeaderProviders } from './harness.js'
import { ReasoningPicker } from './ReasoningPicker.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

function setup(value: ReasoningEffort | null, disabled = false): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  renderWithHeaderProviders(<ReasoningPicker value={value} disabled={disabled} onChange={onChange} />)
  return { onChange }
}

async function openMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '思考强度' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

describe('ReasoningPicker', () => {
  it('labels the pill 跟随提供商 for the null default and checks it in the menu', async () => {
    setup(null)
    expect(screen.getByRole('button', { name: '思考强度' }).textContent).toBe('跟随提供商')
    await openMenu()
    for (const label of ['跟随提供商', '最低', '低', '中', '高']) {
      expect(screen.getByRole('menuitemradio', { name: label })).toBeTruthy()
    }
    expect(screen.getByRole('menuitemradio', { name: '跟随提供商' }).getAttribute('aria-checked')).toBe('true')
  })

  it('checks 低 in the menu while the session carries reasoningEffort "low"', async () => {
    setup('low')
    expect(screen.getByRole('button', { name: '思考强度' }).textContent).toBe('低')
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: '低' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('menuitemradio', { name: '跟随提供商' }).getAttribute('aria-checked')).toBe('false')
  })

  it('fires onChange immediately with the chosen effort', async () => {
    const { onChange } = setup(null)
    await openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '低' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('low')
  })

  it('fires onChange(null) when 跟随提供商 is chosen', async () => {
    const { onChange } = setup('high')
    await openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '跟随提供商' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('disables the pill while disabled', () => {
    setup(null, true)
    expect(screen.getByRole('button', { name: '思考强度' }).getAttribute('disabled')).not.toBeNull()
  })

  // Card U-B (2026-12-14, Cherry ConversationTopBarPortal +
  // ComposerControlScaffolding): 28px entry, 6px side padding, 12px medium
  // foreground label; icon and chevron ride one muted step (--text-2).
  it('presents the pill as a 28px Cherry entry with muted icon and chevron (card U-B)', () => {
    setup(null)
    const pill = screen.getByRole('button', { name: '思考强度' })
    expect(pill.className).toContain('h-[28px]')
    expect(pill.className).toContain('px-1.5')
    expect(pill.className).toContain('font-medium')
    expect(pill.className).toContain('text-[color:var(--text)]')
    expect(pill.querySelectorAll('[class*="--text-2"]')).toHaveLength(2)
    expect(pill.innerHTML).not.toContain('--text-3')
  })
})
