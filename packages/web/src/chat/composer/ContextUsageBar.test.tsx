// Card F2.16 acceptance: the gauge renders the used-context ratio (accessible
// name carries the percentage), turns honey past 80% (exactly 80% stays
// neutral), and the compaction notice appears once and disappears on dismiss,
// staying hidden while the same compaction is still flagged.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { ContextUsageBar, type ContextUsageBarProps } from './ContextUsageBar.js'
import { initI18n } from '../../i18n/index.js'

const base = (overrides: Partial<ContextUsageBarProps> = {}): ContextUsageBarProps => ({
  usedTokens: 0,
  windowTokens: 0,
  ...overrides,
})

const bar = (container: HTMLElement): Element =>
  container.querySelector('[data-part="context-usage-bar"]') as Element

const fill = (container: HTMLElement): Element =>
  container.querySelector('[data-part="context-usage-fill"]') as Element

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

describe('ContextUsageBar ratio', () => {
  it('50% renders a neutral gauge whose accessible name carries the percent', () => {
    const { container } = render(<ContextUsageBar {...base({ usedTokens: 5000, windowTokens: 10000 })} />)
    expect(bar(container).getAttribute('data-honey')).toBe('false')
    expect(fill(container).className).not.toContain('var(--accent)')
    expect(fill(container).className).toContain('bg-[color:var(--text-3)]')
    expect(screen.getByRole('progressbar', { name: '上下文已用 50%' })).toBeTruthy()
    expect(screen.getByText('50%')).toBeTruthy()
  })

  it('85% turns the gauge and the percent label honey', () => {
    const { container } = render(<ContextUsageBar {...base({ usedTokens: 8500, windowTokens: 10000 })} />)
    expect(bar(container).getAttribute('data-honey')).toBe('true')
    expect(fill(container).className).toContain('bg-[color:var(--accent)]')
    expect(screen.getByRole('progressbar', { name: '上下文已用 85%' })).toBeTruthy()
    expect(screen.getByText('85%').className).toContain('text-[color:var(--accent)]')
  })

  it('exactly 80% stays neutral (honey only past the threshold)', () => {
    const { container } = render(<ContextUsageBar {...base({ usedTokens: 8000, windowTokens: 10000 })} />)
    expect(bar(container).getAttribute('data-honey')).toBe('false')
  })

  it('clamps out-of-range ratios into 0–100%', () => {
    render(<ContextUsageBar {...base({ usedTokens: 20000, windowTokens: 10000 })} />)
    expect(screen.getByRole('progressbar', { name: '上下文已用 100%' })).toBeTruthy()
  })

  it('unknown window renders nothing instead of a misleading 0%', () => {
    const { container } = render(<ContextUsageBar {...base({ usedTokens: 10, windowTokens: 0 })} />)
    expect(container.querySelector('[data-part="context-usage-bar"]')).toBeNull()
  })
})

describe('ContextUsageBar compaction notice', () => {
  it('shows the notice while compacted and hides it after dismiss', () => {
    const props = base({ usedTokens: 3000, windowTokens: 10000, compacted: true, onDismissCompacted: vi.fn() })
    const { rerender } = render(<ContextUsageBar {...props} />)
    expect(screen.getByRole('status').textContent).toContain('已压缩更早的内容')

    fireEvent.click(screen.getByRole('button', { name: '关闭压缩提示' }))
    expect(props.onDismissCompacted).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).toBeNull()

    // Same compaction still flagged: the notice stays dismissed.
    rerender(<ContextUsageBar {...base({ usedTokens: 3000, windowTokens: 10000, compacted: true, onDismissCompacted: props.onDismissCompacted })} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('no notice without a compaction', () => {
    render(<ContextUsageBar {...base({ usedTokens: 3000, windowTokens: 10000 })} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a new compaction re-shows the notice after an earlier dismissal', () => {
    const first = base({ usedTokens: 3000, windowTokens: 10000, compacted: true })
    const { rerender } = render(<ContextUsageBar {...first} />)
    fireEvent.click(screen.getByRole('button', { name: '关闭压缩提示' }))
    expect(screen.queryByRole('status')).toBeNull()

    rerender(<ContextUsageBar {...base({ usedTokens: 5000, windowTokens: 10000, compacted: false })} />)
    rerender(<ContextUsageBar {...base({ usedTokens: 6000, windowTokens: 10000, compacted: true })} />)
    expect(screen.getByRole('status').textContent).toContain('已压缩更早的内容')
  })
})

// Card U21 (specs/web/SPEC.md R151 ②): 上下文用量显示格式=精确 swaps the
// percent readout for the exact token counts (the gauge itself is unchanged).
describe('ContextUsageBar 精确 format (U21 · R151)', () => {
  it('exact renders the used/window counts instead of the percent', () => {
    render(<ContextUsageBar {...base({ usedTokens: 12345, windowTokens: 100000, format: 'exact' })} />)
    expect(screen.queryByText('12%')).toBeNull()
    expect(screen.getByText('已用 12,345 / 100,000 Token')).toBeTruthy()
  })

  it('compact (default) keeps the percent readout', () => {
    render(<ContextUsageBar {...base({ usedTokens: 12345, windowTokens: 100000 })} />)
    expect(screen.getByText('12%')).toBeTruthy()
    expect(screen.queryByText(/已用/)).toBeNull()
  })
})
