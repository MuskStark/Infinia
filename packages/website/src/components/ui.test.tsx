import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '../lib/api.js'
import { errorKeyOf } from '../lib/errors.js'
import { formatBytes, formatDate, formatNumber } from '../lib/format.js'
import { Button, Card, Field, Input, Notice, Pill, Skeleton, Tag } from './ui.js'

describe('ui primitives', () => {
  it('renders a busy button as disabled with a spinner', () => {
    const onClick = vi.fn()
    render(
      <Button busy onClick={onClick}>
        save
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'save' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(button.querySelector('[aria-hidden]')?.className).toContain('animate-spin')
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('gives each button look its token class', () => {
    render(
      <>
        <Button>primary</Button>
        <Button variant="neutral">neutral</Button>
        <Button variant="secondary">secondary</Button>
        <Button variant="text">text</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: 'primary' }).className).toContain('bg-[color:var(--accent)]')
    expect(screen.getByRole('button', { name: 'primary' }).className).toContain('text-[color:var(--text-on-accent)]')
    expect(screen.getByRole('button', { name: 'neutral' }).className).toContain('bg-[color:var(--text)]')
    expect(screen.getByRole('button', { name: 'secondary' }).className).toContain('border-[color:var(--border)]')
    expect(screen.getByRole('button', { name: 'text' }).className).toContain('text-[color:var(--accent)]')
  })

  it('binds a field to its control and announces the error (R14)', () => {
    render(
      <Field id="email" label="email" error="nope">
        <Input id="email" invalid />
      </Field>,
    )
    expect((screen.getByLabelText('email') as HTMLInputElement).className).toContain('border-[color:var(--danger)]')
    expect(screen.getByRole('alert').textContent).toBe('nope')
  })

  it('shapes notice, card, pill, tag and skeleton from the tokens', () => {
    const { container } = render(
      <>
        <Notice kind="error">bad</Notice>
        <Notice kind="success">good</Notice>
        <Card>card</Card>
        <Pill active>chip</Pill>
        <Tag tone="success">tag</Tag>
        <Skeleton className="h-10" />
      </>,
    )
    const notice = screen.getByRole('alert')
    expect(notice.className).toContain('bg-[color:var(--danger-soft)]')
    expect(notice.className).toContain('rounded-[10px]')
    expect(screen.getByRole('status').className).toContain('bg-[color:var(--success-soft)]')
    expect(screen.getByText('card').className).toContain('rounded-2xl')
    const chip = screen.getByRole('button', { name: 'chip' })
    expect(chip.className).toContain('rounded-full')
    expect(chip.className).toContain('bg-[color:var(--bg-muted)]')
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('tag').className).toContain('text-[color:var(--success)]')
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })
})

describe('formatting', () => {
  it('writes dates and numbers per language', () => {
    expect(formatDate('2026-12-12T08:00:00.000Z', 'zh')).toBe('2026年12月12日')
    expect(formatDate('2026-12-12T08:00:00.000Z', 'en')).toBe('Dec 12, 2026')
    expect(formatDate('yesterday', 'en')).toBe('yesterday')
    expect(formatNumber(12345, 'en')).toBe('12,345')
    expect(formatBytes(512, 'zh')).toBe('512 B')
    expect(formatBytes(1536, 'en')).toBe('1.5 KB')
    expect(formatBytes(20 * 1024 * 1024, 'en')).toBe('20 MB')
  })
})

describe('error copy', () => {
  it('maps a code to its line and anything else to the generic one', () => {
    expect(errorKeyOf(new ApiError(400, 'INVALID_CREDENTIALS', 'wrong password'))).toBe('error.INVALID_CREDENTIALS')
    expect(errorKeyOf(new ApiError(502, 'SOMETHING_NEW', 'x'))).toBe('common.error')
    expect(errorKeyOf(new TypeError('offline'))).toBe('common.error')
  })
})
