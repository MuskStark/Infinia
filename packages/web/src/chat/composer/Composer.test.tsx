// Card F2.10 acceptance: Enter sends and clears, Shift+Enter keeps the newline
// without sending, Esc stops only while a turn is running, the send/stop
// button follows `status`, `no-model` grays the field and offers the settings
// entry, `awaiting-approval` surfaces the shell's blockedHint, IME composition
// swallows Enter, and past the 12-line cap the field pins to the cap
// (data-clamped + internal scroll) instead of growing.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { Composer, type ComposerProps } from './Composer.js'
import { isApplePlatform } from '../../shortcuts/useGlobalShortcuts.js'
import { initI18n } from '../../i18n/index.js'

const base = (overrides: Partial<ComposerProps> = {}): ComposerProps => ({
  value: '',
  onChange: vi.fn(),
  onSubmit: vi.fn(),
  onStop: vi.fn(),
  status: 'idle',
  ...overrides,
})

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

const lines = (n: number): string => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

describe('Composer keyboard behaviour', () => {
  it('Enter submits the current draft and clears the field', () => {
    const props = base({ value: '你好，Infinia' })
    render(<Composer {...props} />)
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(props.onSubmit).toHaveBeenCalledTimes(1)
    expect(props.onSubmit).toHaveBeenCalledWith('你好，Infinia')
    expect(props.onChange).toHaveBeenCalledTimes(1)
    expect(props.onChange).toHaveBeenCalledWith('')
  })

  it('Shift+Enter keeps the newline and never submits', () => {
    const props = base({ value: '第一行' })
    render(<Composer {...props} />)
    // dispatchEvent returns false iff preventDefault ran, i.e. the composer
    // must leave the browser's newline insertion untouched.
    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })
    const notPrevented = textarea().dispatchEvent(event)
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
    expect(notPrevented).toBe(true)
    expect(event.defaultPrevented).toBe(false)
  })

  it('Esc while running calls onStop, idle Esc does nothing', () => {
    const running = base({ status: 'running', value: '进行中' })
    render(<Composer {...running} />)
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    expect(running.onStop).toHaveBeenCalledTimes(1)
    cleanup()

    const idle = base({ status: 'idle', value: '空闲' })
    render(<Composer {...idle} />)
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    expect(idle.onStop).not.toHaveBeenCalled()
  })

  it('whitespace-only drafts do not submit', () => {
    const props = base({ value: '   ' })
    render(<Composer {...props} />)
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
  })
})

describe('Composer send/stop buttons', () => {
  // Card V-A (audit 3.6, Cherry SendMessageButton.tsx:22-29): the empty state
  // is `aria-disabled` + cursor-not-allowed — the control stays clickable so
  // the click can surface the reason — instead of a dead `disabled` button.
  it('idle renders the send button: aria-disabled when empty, submits on click', () => {
    const props = base({ value: '' })
    const { rerender } = render(<Composer {...props} />)
    const send = screen.getByRole('button', { name: '发送（Enter）' }) as HTMLButtonElement
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(send.hasAttribute('disabled')).toBe(false)
    expect(send.className).toContain('cursor-not-allowed')

    const filled = base({ value: 'hi' })
    rerender(<Composer {...filled} />)
    const enabled = screen.getByRole('button', { name: '发送（Enter）' }) as HTMLButtonElement
    expect(enabled.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(enabled)
    expect(filled.onSubmit).toHaveBeenCalledTimes(1)
    expect(filled.onSubmit).toHaveBeenCalledWith('hi')
    expect(filled.onChange).toHaveBeenCalledWith('')
  })

  it('clicking the aria-disabled send surfaces the empty reason, not a submit', () => {
    const onSendRejected = vi.fn()
    const props = base({ value: '   ', onSendRejected })
    render(<Composer {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '发送（Enter）' }))
    expect(onSendRejected).toHaveBeenCalledTimes(1)
    expect(onSendRejected).toHaveBeenCalledWith('empty')
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
  })

  it('the blocked state reports "blocked" and works without the callback', () => {
    const onSendRejected = vi.fn()
    const props = base({ value: '', disabledReason: 'no-model', onSendRejected })
    render(<Composer {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '发送（Enter）' }))
    expect(onSendRejected).toHaveBeenCalledWith('blocked')
    expect(props.onSubmit).not.toHaveBeenCalled()

    // The callback is optional: a bare composer must not crash on the click.
    cleanup()
    const bare = base({ value: '', disabledReason: 'no-model' })
    render(<Composer {...bare} />)
    fireEvent.click(screen.getByRole('button', { name: '发送（Enter）' }))
    expect(bare.onSubmit).not.toHaveBeenCalled()
  })

  // Card V-A (audit 3.7, Cherry SendMessageButton.tsx:40-43
  // TooltipLabelWithShortcut): the title/aria-label carries the ACTIVE send
  // shortcut from general.sendKey.
  it('the send title carries the active shortcut label', () => {
    const mod = isApplePlatform(window.navigator.userAgent) ? '⌘' : 'Ctrl'
    const first = base({ value: 'x', sendKey: 'enter' })
    const { rerender } = render(<Composer {...first} />)
    const enter = screen.getByRole('button', { name: '发送（Enter）' }) as HTMLButtonElement
    expect(enter.getAttribute('title')).toBe('发送（Enter）')
    expect(enter.getAttribute('aria-label')).toBe('发送（Enter）')

    rerender(<Composer {...base({ value: 'x', sendKey: 'modEnter' })} />)
    const modEnter = screen.getByRole('button', { name: `发送（${mod}+Enter）` }) as HTMLButtonElement
    expect(modEnter.getAttribute('title')).toBe(`发送（${mod}+Enter）`)
  })

  it('running renders the stop button which calls onStop', () => {
    const props = base({ status: 'running' })
    render(<Composer {...props} />)
    expect(screen.queryByRole('button', { name: '发送（Enter）' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    expect(props.onStop).toHaveBeenCalledTimes(1)
  })
})

describe('Composer disabled states', () => {
  it('no-model disables the field, shows the hint and the settings entry', () => {
    const props = base({ value: '待发送', disabledReason: 'no-model', onOpenSettings: vi.fn() })
    render(<Composer {...props} />)
    const field = textarea()
    expect(field.disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('还没有可用模型')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()

    const open = screen.getByRole('button', { name: '去设置' }) as HTMLButtonElement
    fireEvent.click(open)
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('no-model without onOpenSettings still renders (button becomes a no-op)', () => {
    render(<Composer {...base({ disabledReason: 'no-model' })} />)
    expect(screen.getByRole('button', { name: '去设置' })).toBeTruthy()
    expect(textarea().disabled).toBe(true)
  })

  it('awaiting-approval disables the field and renders the blockedHint', () => {
    render(
      <Composer
        {...base({
          status: 'awaiting-approval',
          value: '被阻塞',
          disabledReason: 'awaiting-approval',
          blockedHint: <div>有等待你批准的操作，处理后再继续发送。</div>,
        })}
      />,
    )
    expect(textarea().disabled).toBe(true)
    expect(screen.getByText('有等待你批准的操作，处理后再继续发送。')).toBeTruthy()
  })
})

describe('Composer IME composition', () => {
  it('Enter during composition confirms the candidate instead of sending', () => {
    const props = base({ value: 'nihao' })
    render(<Composer {...props} />)
    fireEvent.compositionStart(textarea())
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(props.onSubmit).not.toHaveBeenCalled()

    fireEvent.compositionEnd(textarea())
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(props.onSubmit).toHaveBeenCalledTimes(1)
    expect(props.onSubmit).toHaveBeenCalledWith('nihao')
    expect(props.onChange).toHaveBeenCalledWith('')
  })

  it('does not hand composing keys to the interceptor (the @ / panel must not pick a candidate)', () => {
    // With an IME, Enter confirms the pinyin candidate. The panel's
    // interceptor runs before the composition check, so it took that Enter
    // as "pick the first item" and swallowed the candidate.
    const interceptKeyDown = vi.fn(() => true)
    const props = base({ value: '@ni', interceptKeyDown })
    render(<Composer {...props} />)
    fireEvent.compositionStart(textarea())
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
    expect(interceptKeyDown).not.toHaveBeenCalled()

    fireEvent.compositionEnd(textarea())
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(interceptKeyDown).toHaveBeenCalledTimes(1)
    // A keydown that only the native event marks as composing is left alone too.
    fireEvent.keyDown(textarea(), { key: 'Enter', isComposing: true })
    expect(interceptKeyDown).toHaveBeenCalledTimes(1)
  })

  it('Enter with a composing nativeEvent is swallowed', () => {
    const props = base({ value: 'composition' })
    render(<Composer {...props} />)
    fireEvent.keyDown(textarea(), { key: 'Enter', isComposing: true })
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
  })
})

describe('Composer auto-grow cap', () => {
  it('under the cap the field reports its line count and hides overflow', () => {
    const props = base({ value: 'a\nb' })
    const { container } = render(<Composer {...props} />)
    const field = textarea()
    expect(field.getAttribute('data-lines')).toBe('2')
    expect(field.getAttribute('data-clamped')).toBe('false')
    expect(field.className).toContain('overflow-y-hidden')
    expect(container.querySelector('[data-part="composer"]')).toBeTruthy()
  })

  it('past the 12-line cap the field clamps and scrolls internally', () => {
    const props = base({ value: lines(2) })
    const { rerender } = render(<Composer {...props} />)
    expect(textarea().getAttribute('data-clamped')).toBe('false')

    rerender(<Composer {...base({ value: lines(13) })} />)
    const field = textarea()
    expect(field.getAttribute('data-lines')).toBe('13')
    expect(field.getAttribute('data-clamped')).toBe('true')
    expect(field.className).toContain('overflow-y-auto')
    expect(field.className).not.toContain('overflow-y-hidden')
  })
})

// E244 (specs/web R127 ②, card R9.3): the composer box fills the narrow
// column's content width — the 772px cap and its own mx-auto are gone (the
// outer column centres it) — with the hairline --border instead of the
// strong border, and 14px body type.
describe('composer card (specs/web R127 ②, card R9.3)', () => {
  it('drops the width cap and the strong border from the composer box (E244)', () => {
    render(<Composer {...base()} />)
    const card = document.querySelector('[data-part="composer"]')
    if (card === null) throw new Error('composer card missing')
    expect(card.className).toContain('w-full')
    expect(card.className).toContain('rounded-[20px]')
    expect(card.className).toContain('border-[0.5px]')
    expect(card.className).toContain('border-[color:var(--border)]')
    expect(card.className).toContain('shadow-[var(--shadow-sm)]')
    expect(card.className).not.toContain('mx-auto')
    expect(card.className).not.toContain('max-w-[772px]')
    expect(card.className).not.toContain('border-[color:var(--border-strong)]')
    expect(textarea().className).toContain('text-[length:var(--fs-14)]')
    expect(textarea().className).not.toContain('var(--fs-15)')
  })
})

// Card U-D (Cherry composerSizing.getComposerEditorMinHeight): the empty
// field stands at two text lines — ceil(lineHeight × 2 + 6) from the same
// measured line height the auto-grow clamp uses. jsdom resolves the inline
// `1.4` line height against its 16px default font to 22.4px per line, so the
// value here is ceil(22.4 × 2 + 6) = 51px (a real run at the 14px composer
// font lands on Cherry's 46px).
describe('composer textarea minimum height (card U-D)', () => {
  it('carries the two-line minimum height inline instead of the old 26px class', () => {
    const { container } = render(<Composer {...base()} />)
    const field = textarea()
    expect(field.className).not.toContain('min-h-[26px]')
    expect(field.style.minHeight).toBe('51px')
    expect(container.querySelector('[data-slot="composer-input"]')).not.toBeNull()
  })

  it('keeps the two-line minimum when the draft grows past it', () => {
    render(<Composer {...base({ value: lines(3) })} />)
    expect(textarea().style.minHeight).toBe('51px')
  })
})

// R161 (card W-D): the ghost's placeholder suppression — the shell passes ''
// while the suggestion overlay is visible and nothing (default copy) otherwise.
describe('composer placeholder override (R161)', () => {
  it("accepts a placeholder override; absent reads the default copy", () => {
    render(<Composer {...base({ placeholder: '' })} />)
    expect(textarea().placeholder).toBe('')
    cleanup()
    render(<Composer {...base()} />)
    expect(textarea().placeholder).toContain('输入消息')
  })
})
