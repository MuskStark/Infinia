/*
 * Settings card and row metrics (specs/web/SPEC.md R128 ③④, E245): the two
 * card primitive sets (the appearance page's SettingGroup and the shared
 * SettingCard) and the label-column SettingsRow carry Cherry's latest
 * numbers — a 14px-radius unshadowed card padded 16px/14px by the primitive
 * itself (pad={false} strips it for edge-to-edge table cards), 14px/20
 * semibold card titles, my-3 dividers, 32px rows with 24px column gap and
 * 13.5px/20 row labels. jsdom loads no CSS, so the class strings are
 * asserted as token lists.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { SettingsRow } from './controls.js'
import {
  SettingDivider,
  SettingGroup,
  SettingRow as AppearanceRow,
  SettingRowTitle,
  SettingTitle,
} from './appearance/primitives.js'
import {
  SettingCard,
  SettingCardDivider,
  SettingCardRow,
  SettingCardRowTitle,
  SettingCardTitle,
} from './pages/data/primitives.js'

afterEach(cleanup)

const tokensOf = (element: Element | null): string[] =>
  (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

describe('SettingGroup metrics (E245)', () => {
  it('is an unshadowed 14px card padded by the primitive', () => {
    render(
      <SettingGroup testId="group">
        <SettingTitle>标题</SettingTitle>
        <SettingDivider />
        <AppearanceRow>
          <SettingRowTitle>标签</SettingRowTitle>
        </AppearanceRow>
      </SettingGroup>,
    )
    const card = tokensOf(document.querySelector('[data-testid="group"]'))
    for (const token of ['rounded-xl', 'border', 'border-[color:var(--border)]', 'bg-[color:var(--bg)]', 'px-4', 'py-3.5']) {
      expect(card.some((candidate) => candidate === token), token).toBe(true)
    }
    // No shadow on the card, and no caller-supplied padding (R128 ③).
    expect(card.some((token) => token.includes('shadow'))).toBe(false)
    expect(card.some((token) => token === 'p-4' || token === 'p-5')).toBe(false)
    // Title 14px/20 semibold (was 15px).
    const title = tokensOf(document.querySelector('[data-part="appearance-group-title"]'))
    expect(title.includes('text-[length:var(--fs-14)]')).toBe(true)
    expect(title.includes('font-semibold')).toBe(true)
    expect(title.includes('leading-5')).toBe(true)
    expect(title.includes('text-[length:var(--fs-15)]')).toBe(false)
    // Divider my-3 (was my-2.5).
    const divider = tokensOf(document.querySelector('[data-part="appearance-group"] [role="separator"]'))
    expect(divider.includes('my-3')).toBe(true)
    expect(divider.includes('my-2.5')).toBe(false)
    // Row 32px min height, 24px column gap (was 24px/16px).
    const row = tokensOf(document.querySelector('[data-part="appearance-row"]'))
    expect(row.includes('min-h-8')).toBe(true)
    expect(row.includes('gap-x-6')).toBe(true)
    expect(row.includes('min-h-6')).toBe(false)
    expect(row.includes('gap-x-4')).toBe(false)
    // Row label 13.5px/20 (was 12px/16).
    const label = tokensOf(document.querySelector('[data-part="appearance-row"] > div'))
    expect(label.includes('text-[length:var(--fs-13-5)]')).toBe(true)
    expect(label.includes('leading-5')).toBe(true)
    expect(label.includes('text-[length:var(--fs-12)]')).toBe(false)
  })

  it('strips every padding class from the card when pad={false}', () => {
    render(<SettingGroup testId="bare" pad={false}>内容</SettingGroup>)
    const card = tokensOf(document.querySelector('[data-testid="bare"]'))
    for (const token of card) {
      expect(/^p(?:x|y|l|r|t|b)?-/.test(token), token).toBe(false)
    }
  })
})

describe('SettingCard metrics (E245)', () => {
  it('is the same unshadowed card with the primitive-owned padding', () => {
    render(
      <SettingCard testId="card">
        <SettingCardTitle>标题</SettingCardTitle>
        <SettingCardDivider />
        <SettingCardRow>
          <SettingCardRowTitle>标签</SettingCardRowTitle>
        </SettingCardRow>
      </SettingCard>,
    )
    const card = tokensOf(document.querySelector('[data-testid="card"]'))
    for (const token of ['rounded-xl', 'border', 'border-[color:var(--border)]', 'bg-[color:var(--bg)]', 'px-4', 'py-3.5']) {
      expect(card.some((candidate) => candidate === token), token).toBe(true)
    }
    expect(card.some((token) => token.includes('shadow'))).toBe(false)
    expect(card.some((token) => token === 'p-4' || token === 'p-5')).toBe(false)
    const title = tokensOf(document.querySelector('[data-part="settings-card-title"]'))
    expect(title.includes('text-[length:var(--fs-14)]')).toBe(true)
    expect(title.includes('font-semibold')).toBe(true)
    expect(title.includes('leading-5')).toBe(true)
    const divider = tokensOf(document.querySelector('[data-part="settings-card"] [role="separator"]'))
    expect(divider.includes('my-3')).toBe(true)
    const row = tokensOf(document.querySelector('[data-part="settings-card-row"]'))
    expect(row.includes('min-h-8')).toBe(true)
    expect(row.includes('gap-x-6')).toBe(true)
    expect(row.includes('min-h-6')).toBe(false)
    const label = tokensOf(document.querySelector('[data-part="settings-card-row"] > div'))
    expect(label.includes('text-[length:var(--fs-13-5)]')).toBe(true)
    expect(label.includes('leading-5')).toBe(true)
    expect(label.includes('text-[length:var(--fs-12)]')).toBe(false)
  })

  it('strips every padding class from the card when pad={false}', () => {
    render(<SettingCard testId="bare-card" pad={false}>内容</SettingCard>)
    const card = tokensOf(document.querySelector('[data-testid="bare-card"]'))
    for (const token of card) {
      expect(/^p(?:x|y|l|r|t|b)?-/.test(token), token).toBe(false)
    }
  })
})

describe('SettingsRow label-column metrics (R128 ④, E245)', () => {
  it('uses a 13.5px regular label and 12px row padding', () => {
    render(<SettingsRow label="标签">控件</SettingsRow>)
    const row = document.querySelector('[data-part="settings-row"]')
    expect(row).not.toBeNull()
    const rowTokens = tokensOf(row)
    expect(rowTokens.includes('py-3')).toBe(true)
    expect(rowTokens.includes('py-4')).toBe(false)
    const label = tokensOf(row!.firstElementChild)
    expect(label.includes('text-[length:var(--fs-13-5)]')).toBe(true)
    expect(label.includes('leading-5')).toBe(true)
    expect(label.includes('font-normal')).toBe(true)
    expect(label.includes('font-medium')).toBe(false)
  })
})
