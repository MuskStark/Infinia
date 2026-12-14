// Card F2.16 acceptance, redrawn to Cherry's ring (2026-12-14): the ring
// carries the used-context ratio (CSS progress variable, accessible name with
// the percentage), its colour ramps green → amber → red, an unknown window
// renders nothing, and the compaction notice appears once and disappears on
// dismiss, staying hidden while the same compaction is still flagged.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  ContextCompactionNotice,
  ContextUsageControl,
  compactTokenCount,
  contextUsageColor,
  normalizeContextPercentage,
} from './ContextUsage.js'
import { initI18n } from '../../i18n/index.js'

const ring = (container: HTMLElement): HTMLElement => container.querySelector('[data-part="context-usage-ring"]') as HTMLElement

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

describe('ContextUsageControl ring', () => {
  it('renders the ratio as the arc progress and names the percentage', () => {
    const { container } = render(<ContextUsageControl usedTokens={5000} windowTokens={10000} />)
    const element = ring(container)
    expect(element.getAttribute('aria-valuenow')).toBe('50')
    expect(element.getAttribute('aria-label')).toContain('50%')
    expect(element.style.getPropertyValue('--context-usage-progress')).toBe('50%')
    expect(element.getAttribute('data-percent')).toBe('50')
  })

  it('clamps over-100% usage to a full ring', () => {
    const { container } = render(<ContextUsageControl usedTokens={20000} windowTokens={10000} />)
    expect(ring(container).getAttribute('aria-valuenow')).toBe('100')
    expect(ring(container).style.getPropertyValue('--context-usage-progress')).toBe('100%')
  })

  it('renders nothing without a known window', () => {
    const { container } = render(<ContextUsageControl usedTokens={10} windowTokens={0} />)
    expect(container.querySelector('[data-part="context-usage-ring"]')).toBeNull()
  })

  it('is a focusable meter that pulses only while busy', () => {
    const { container, rerender } = render(<ContextUsageControl usedTokens={10} windowTokens={10000} />)
    expect(ring(container).getAttribute('tabindex')).toBe('0')
    expect(ring(container).getAttribute('aria-busy')).toBeNull()
    rerender(<ContextUsageControl usedTokens={10} windowTokens={10000} busy />)
    expect(ring(container).getAttribute('aria-busy')).toBe('true')
    expect(ring(container).className).toContain('animate-pulse')
  })
})

describe('context usage colour and number helpers', () => {
  it('is pure green at 0, the amber blend at 50 and pure red at 100', () => {
    expect(contextUsageColor(0)).toBe('color-mix(in oklch, var(--success) 100%, oklch(0.83 0.164 84) 0%)')
    expect(contextUsageColor(50)).toBe('color-mix(in oklch, var(--success) 0%, oklch(0.83 0.164 84) 100%)')
    expect(contextUsageColor(100)).toBe('color-mix(in oklch, oklch(0.83 0.164 84) 0%, var(--danger) 100%)')
    expect(contextUsageColor(25)).toBe('color-mix(in oklch, var(--success) 50%, oklch(0.83 0.164 84) 50%)')
    expect(contextUsageColor(75)).toBe('color-mix(in oklch, oklch(0.83 0.164 84) 50%, var(--danger) 50%)')
  })

  it('normalizes percentages and compacts token counts', () => {
    expect(normalizeContextPercentage(-4)).toBe(0)
    expect(normalizeContextPercentage(140)).toBe(100)
    expect(normalizeContextPercentage(12.6)).toBe(13)
    expect(normalizeContextPercentage(Number.NaN)).toBe(0)
    expect(compactTokenCount(999)).toBe('999')
    expect(compactTokenCount(12345)).toBe('12.3K')
    expect(compactTokenCount(128000)).toBe('128K')
  })
})

describe('ContextCompactionNotice', () => {
  it('shows the notice and hides it on dismiss, staying hidden while still compacted', () => {
    const onDismiss = vi.fn()
    const { rerender, container } = render(<ContextCompactionNotice compacted onDismiss={onDismiss} />)
    expect(container.querySelector('[data-part="context-compacted"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '关闭压缩提示' }))
    expect(container.querySelector('[data-part="context-compacted"]')).toBeNull()
    expect(onDismiss).toHaveBeenCalledTimes(1)
    // Still flagged: the dismissal holds.
    rerender(<ContextCompactionNotice compacted onDismiss={onDismiss} />)
    expect(container.querySelector('[data-part="context-compacted"]')).toBeNull()
  })

  it('renders nothing when nothing was compacted', () => {
    const { container } = render(<ContextCompactionNotice compacted={false} />)
    expect(container.querySelector('[data-part="context-compacted"]')).toBeNull()
  })

  it('shows the notice again for a new compaction', () => {
    const { rerender, container } = render(<ContextCompactionNotice compacted />)
    fireEvent.click(screen.getByRole('button', { name: '关闭压缩提示' }))
    rerender(<ContextCompactionNotice compacted={false} />)
    rerender(<ContextCompactionNotice compacted />)
    expect(container.querySelector('[data-part="context-compacted"]')).not.toBeNull()
  })
})
