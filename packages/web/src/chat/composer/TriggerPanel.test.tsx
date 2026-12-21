// Card V-B acceptance (audit 3.8; Cherry QuickPanelView.tsx:1136-1140): the
// trigger panel is Cherry's translucent blur card — 76% --bg ground,
// backdrop-blur-2xl, a 0.5px border in --border, no shadow — mounted in the
// enter state (translate-y-0/opacity-100 over the 140ms in-ease), with the
// motion classes dropped entirely under reduced motion while the
// motion-reduce variants stay in the base class.
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { TriggerPanel } from './TriggerPanel.js'
import { initI18n } from '../../i18n/index.js'

// R152-style module mock behind a mutable flag so the reduced-motion case can
// flip it without touching the other suites.
const reducedMotion = vi.hoisted(() => ({ value: false }))
vi.mock('../messages/useReducedMotion.js', () => ({
  useReducedMotion: (): boolean => reducedMotion.value,
}))

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  reducedMotion.value = false
  cleanup()
})

const items = [
  { id: 'f_1', label: 'README.md', hint: 'docs' },
  { id: 'f_2', label: 'main.ts' },
]

const panel = (): HTMLElement => {
  const node = document.querySelector('[data-part="trigger-panel"]')
  if (node === null) throw new Error('trigger panel missing')
  return node as HTMLElement
}

describe('TriggerPanel surface (card V-B)', () => {
  it('renders the Cherry translucent blur card with the enter motion pair', () => {
    render(<TriggerPanel kind="mention" items={items} activeIndex={0} onPick={vi.fn()} />)
    const classes = [...panel().classList]
    expect(classes).toContain('backdrop-blur-2xl')
    expect(classes).toContain('bg-[color:color-mix(in_srgb,var(--bg)_76%,transparent)]')
    expect(classes).toContain('border-[0.5px]')
    expect(classes).toContain('border-[color:var(--border)]')
    expect(classes.join(' ')).not.toContain('border-[color:var(--border-strong)]')
    expect(classes).not.toContain('shadow-[var(--shadow-md)]')
    expect(classes).not.toContain('bg-[color:var(--bg)]')
    expect(classes).toContain('translate-y-0')
    expect(classes).toContain('opacity-100')
    expect(classes).not.toContain('translate-y-2')
    expect(classes).not.toContain('opacity-0')
    expect(classes).toContain('transition-[translate,opacity]')
    expect(classes).toContain('duration-[140ms]')
    expect(classes).toContain('ease-[cubic-bezier(0.16,1,0.3,1)]')
    expect(classes).toContain('motion-reduce:translate-y-0')
    expect(classes).toContain('motion-reduce:transition-none')
    // Radius and width stay as they were.
    expect(classes).toContain('rounded-[var(--r-md)]')
    expect(classes).toContain('w-[min(420px,100%)]')
  })

  it('the empty-items branch carries the same surface', () => {
    render(<TriggerPanel kind="skill" items={[]} activeIndex={0} onPick={vi.fn()} />)
    const classes = [...panel().classList]
    expect(classes).toContain('backdrop-blur-2xl')
    expect(classes).toContain('bg-[color:color-mix(in_srgb,var(--bg)_76%,transparent)]')
    expect(classes).toContain('border-[0.5px]')
    expect(classes).toContain('translate-y-0')
    expect(classes).toContain('opacity-100')
  })

  it('drops the motion classes under reduced motion (the reduced variants remain)', () => {
    reducedMotion.value = true
    render(<TriggerPanel kind="mention" items={items} activeIndex={0} onPick={vi.fn()} />)
    const classes = [...panel().classList]
    expect(classes).not.toContain('transition-[translate,opacity]')
    expect(classes).not.toContain('duration-[140ms]')
    expect(classes).not.toContain('ease-[cubic-bezier(0.16,1,0.3,1)]')
    expect(classes).not.toContain('translate-y-0')
    expect(classes).not.toContain('opacity-100')
    expect(classes).toContain('motion-reduce:translate-y-0')
    expect(classes).toContain('motion-reduce:transition-none')
    // The translucent surface itself is motion-independent.
    expect(classes).toContain('backdrop-blur-2xl')
  })
})
