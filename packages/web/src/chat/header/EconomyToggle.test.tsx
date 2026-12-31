/*
 * EconomyToggle presentation (specs/economy R2, R7): an off pill with
 * aria-pressed=false that flips its argument on click, an on pill with
 * aria-pressed=true wearing the accent selected tone (the PlanToggle
 * token), a disabled pill that never fires, and the help tooltip — the
 * auto-model line only rides along while the caller hands a model label
 * over. The real Tooltip is Cherry's hover/focus-visible primitive that
 * jsdom cannot open, so the test swaps it for a passthrough that renders
 * the content inline; the content logic stays under test, the open-on-hover
 * behavior is the library's.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

vi.mock('@infinia/v2-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@infinia/v2-ui')>()
  const TooltipPassthrough = ({ content, children }: { content: ReactNode; children: ReactNode }) => (
    <>
      {children}
      <div data-part="economy-toggle-tooltip">{content}</div>
    </>
  )
  return { ...actual, Tooltip: TooltipPassthrough }
})

import { initI18n } from '../../i18n/index.js'
import { EconomyToggle } from './EconomyToggle.js'

function setup(
  on: boolean,
  autoModelLabel: string | null = null,
  disabled = false,
): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  render(<EconomyToggle on={on} autoModelLabel={autoModelLabel} disabled={disabled} onChange={onChange} />)
  return { onChange }
}

const pill = (): HTMLElement => screen.getByRole('button', { name: '经济模式' })

const HINT =
  '开启后，简单重复的高消耗工作默认交给子代理，子代理自动选用最经济的模型。下一个回合起生效。'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('EconomyToggle (specs/economy R2)', () => {
  it('renders the off pill with aria-pressed=false and the plain pill tone', () => {
    setup(false)
    expect(pill().getAttribute('data-part')).toBe('economy-toggle')
    expect(pill().getAttribute('aria-pressed')).toBe('false')
    expect(pill().textContent).toBe('经济模式')
    expect(pill().className).not.toContain('--accent-soft')
  })

  it('renders the on pill with aria-pressed=true wearing the accent selected tone', () => {
    setup(true)
    expect(pill().getAttribute('aria-pressed')).toBe('true')
    expect(pill().className).toContain('--accent-soft')
    expect(pill().className).toContain('--accent')
  })

  it('fires onChange(true) from off and onChange(false) from on', () => {
    const off = setup(false)
    fireEvent.click(pill())
    expect(off.onChange).toHaveBeenCalledTimes(1)
    expect(off.onChange).toHaveBeenCalledWith(true)
    cleanup()
    const on = setup(true)
    fireEvent.click(pill())
    expect(on.onChange).toHaveBeenCalledTimes(1)
    expect(on.onChange).toHaveBeenCalledWith(false)
  })

  it('never fires while disabled', () => {
    const { onChange } = setup(false, null, true)
    expect(pill().getAttribute('disabled')).not.toBeNull()
    fireEvent.click(pill())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows only the hint while the auto step names no model', () => {
    setup(false)
    expect(screen.getByText(HINT)).toBeTruthy()
    expect(screen.queryByText(/子代理将自动使用/)).toBeNull()
  })

  it('appends the auto-model line while the caller hands a label over (R7)', () => {
    setup(true, '小模型 X')
    expect(screen.getByText(HINT)).toBeTruthy()
    expect(screen.getByText('子代理将自动使用：小模型 X')).toBeTruthy()
  })
})
