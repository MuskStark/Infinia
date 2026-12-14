import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { EffectBadge, IconCircle, StatusDot } from './primitives.js'
import primitivesSource from './primitives.tsx?raw'

afterEach(cleanup)

describe('IconCircle', () => {
  it('renders a keyboard-reachable button with an accessible name', () => {
    render(<IconCircle icon={null} label="会话" />)
    const button = screen.getByRole('button', { name: '会话' })
    button.focus()
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('title')).toBe('会话')
  })

  it('marks the current item with aria-current and the honey styling', () => {
    const { rerender } = render(<IconCircle icon={null} label="会话" />)
    expect(screen.getByRole('button', { name: '会话' }).getAttribute('aria-current')).toBeNull()

    rerender(<IconCircle icon={null} label="会话" current />)
    const current = screen.getByRole('button', { name: '会话' })
    expect(current.getAttribute('aria-current')).toBe('true')
    expect(current.getAttribute('data-current')).toBe('true')
    expect(current.className).toContain('var(--accent-soft)')
    expect(current.className).toContain('var(--accent)')
    // The current item keeps its honey background, so it has no gray hover.
    expect(current.className).not.toContain('hover:bg-')
  })

  it('switches between the expanded rail shape and the collapsed circle', () => {
    const { rerender } = render(<IconCircle icon={null} label="会话" />)
    const expanded = screen.getByRole('button', { name: '会话' })
    expect(expanded.className).toContain('rounded-[14px]')
    expect(expanded.className).toContain('w-[42px]')

    rerender(<IconCircle icon={null} label="会话" collapsed />)
    const collapsed = screen.getByRole('button', { name: '会话' })
    expect(collapsed.getAttribute('data-collapsed')).toBe('true')
    expect(collapsed.className).toContain('rounded-full')
    expect(collapsed.className).not.toContain('rounded-[14px]')
  })
})

describe('StatusDot', () => {
  it('renders with the role of an image and a label-derived accessible name', () => {
    render(<StatusDot tone="running" label="运行中" />)
    const dot = screen.getByRole('img', { name: '运行中' })
    expect(dot.getAttribute('data-tone')).toBe('running')
    expect(dot.className).toContain('rounded-full')
  })

  it('picks the color per status tone', () => {
    const cases = [
      { tone: 'running', colorVar: 'var(--info)' },
      { tone: 'awaiting-approval', colorVar: 'var(--accent)' },
      { tone: 'ok', colorVar: 'var(--success)' },
      { tone: 'neutral', colorVar: 'var(--text-3)' },
    ] as const

    const { rerender } = render(<StatusDot tone="running" label="状态" />)
    for (const { tone, colorVar } of cases) {
      rerender(<StatusDot tone={tone} label="状态" />)
      const dot = screen.getByRole('img', { name: '状态' })
      expect(dot.getAttribute('data-tone')).toBe(tone)
      expect(dot.className).toContain(colorVar)
    }
  })
})

describe('EffectBadge', () => {
  it('renders its localized text as content', () => {
    render(<EffectBadge effect="network">联网</EffectBadge>)
    const badge = screen.getByText('联网')
    expect(badge.getAttribute('data-effect')).toBe('network')
  })

  it('picks the color per tool effect', () => {
    const cases = [
      { effect: 'read', label: '读取', colorVar: 'var(--border)' },
      { effect: 'write', label: '写入', colorVar: 'var(--accent-soft)' },
      { effect: 'execute', label: '执行', colorVar: 'var(--danger)' },
      { effect: 'network', label: '联网', colorVar: 'var(--info)' },
    ] as const

    const { rerender } = render(<EffectBadge effect="read">读取</EffectBadge>)
    for (const { effect, label, colorVar } of cases) {
      rerender(<EffectBadge effect={effect}>{label}</EffectBadge>)
      const badge = screen.getByText(label)
      expect(badge.getAttribute('data-effect')).toBe(effect)
      expect(badge.className).toContain(colorVar)
    }
  })
})

describe('theme-variable rule', () => {
  it('primitives.tsx contains no hardcoded hex colors in either theme', () => {
    expect(primitivesSource).toMatch(/var\(--/)
    expect(primitivesSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})
