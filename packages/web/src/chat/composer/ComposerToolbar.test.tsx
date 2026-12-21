// Card U9 / specs/web R99 composer toolbar acceptance: the bottom row keeps
// Cherry's slots — paperclip and image wired to the picker, the web-search
// globe and dictation mic rendered disabled (no feature in this repo), and
// the「＋」menu inserting the `/` / `@` trigger so the F2.11 panels open.
// The send button is Cherry's filled round chip and switches to the red
// stop round button while running.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { Composer } from './Composer.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const base = {
  value: '',
  onChange: vi.fn(),
  onSubmit: vi.fn(),
  onStop: vi.fn(),
  status: 'idle' as const,
}

describe('Composer toolbar (specs/web R99)', () => {
  it('renders the wired attach slots, the mic disabled, and the globe per configuration (R149)', () => {
    const onPickFiles = vi.fn()
    render(<Composer {...base} toolbar={{ onPickFiles, onPickImages: onPickFiles }} />)
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    expect(onPickFiles).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '添加图片' }))
    expect(onPickFiles).toHaveBeenCalledTimes(2)
    // Unconfigured: the globe renders disabled pointing at the settings page.
    const globe = screen.getByRole('button', { name: '网络搜索' }) as HTMLButtonElement
    expect(globe.disabled).toBe(true)
    expect(globe.getAttribute('title')).toBe('联网搜索未配置（设置 → 联网搜索）')
    expect((screen.getByRole('button', { name: '听写' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('the configured globe toggles web search and renders the pressed state (specs/settings R34)', () => {
    const onToggle = vi.fn()
    render(
      <Composer
        {...base}
        toolbar={{ webSearch: { configured: true, enabled: true, onToggle } }}
      />,
    )
    const globe = screen.getByRole('button', { name: '网络搜索' }) as HTMLButtonElement
    expect(globe.disabled).toBe(false)
    expect(globe.getAttribute('aria-pressed')).toBe('true')
    // Card U-D (Cherry ComposerControlScaffolding `aria-pressed:bg-accent`):
    // the pressed toggle takes the accent tint background + accent text.
    expect(globe.className).toContain('!bg-[color:var(--accent-soft)]')
    expect(globe.className).toContain('!text-[color:var(--accent)]')
    fireEvent.click(globe)
    expect(onToggle).toHaveBeenCalledWith(false)
  })

  // Card U-D (Cherry ComposerControlScaffolding `hover:bg-accent`): every
  // tool button hovers on the accent tint, not the neutral --bg-hover.
  it('tool buttons hover on the accent tint (card U-D)', () => {
    render(<Composer {...base} toolbar={{ onPickFiles: vi.fn() }} />)
    const paperclip = screen.getByRole('button', { name: '添加附件' })
    expect(paperclip.className).toContain('hover:bg-[color:var(--accent-soft)]')
    expect(paperclip.className).not.toContain('hover:bg-[color:var(--bg-hover)]')
  })

  it('the ＋ menu inserts the trigger char and closes', () => {
    const onChange = vi.fn()
    const onTriggerSkill = vi.fn()
    render(
      <Composer
        {...base}
        value="当前草稿"
        onChange={onChange}
        toolbar={{ onTrigger: onTriggerSkill }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    const menu = document.querySelector('[data-part="composer-more-menu"]')
    expect(menu).not.toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: '技能指令' }))
    // The shell appends the trigger to the draft — the callback receives the kind.
    expect(onTriggerSkill).toHaveBeenCalledWith('skill')
    expect(document.querySelector('[data-part="composer-more-menu"]')).toBeNull()
    cleanup()
    render(
      <Composer {...base} value="" onChange={onChange} toolbar={{ onTrigger: onTriggerSkill }} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '引用文件' }))
    expect(onTriggerSkill).toHaveBeenLastCalledWith('mention')
  })

  it('the ＋ menu closes on an outside pointerdown and on Escape 〔2026-12-13 补 · 代码审查〕', () => {
    const onTrigger = vi.fn()
    render(<Composer {...base} toolbar={{ onTrigger }} />)
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(document.querySelector('[data-part="composer-more-menu"]')).not.toBeNull()

    const menuOpen = (): Element | null => document.querySelector('[data-part="composer-more-menu"]')
    const menu = menuOpen() as HTMLElement

    // A pointerdown inside the menu does not close it (raw DOM events: the
    // document-level listeners are native, so act wraps the state flush).
    act(() => {
      menu.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(menuOpen()).not.toBeNull()

    // A pointerdown outside (the composer card is outside the menu root) closes it.
    const composerCard = document.querySelector('[data-part="composer"]') as HTMLElement
    act(() => {
      composerCard.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(menuOpen()).toBeNull()

    // Escape closes it too.
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(menuOpen()).not.toBeNull()
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(menuOpen()).toBeNull()
    expect(onTrigger).not.toHaveBeenCalled()
  })

  it('empty draft disables the send chip; running swaps it for the stop round button', () => {
    const onStop = vi.fn()
    const { rerender } = render(<Composer {...base} value="" onStop={onStop} />)
    // Card V-A (Cherry SendMessageButton.tsx:22-29 + 40-43): the empty chip is
    // aria-disabled (still clickable → surfaces the reason), never `disabled`,
    // and its accessible name carries the active shortcut (发送（Enter）).
    const send = screen.getByRole('button', { name: '发送（Enter）' }) as HTMLButtonElement
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(send.hasAttribute('disabled')).toBe(false)
    rerender(<Composer {...base} value="内容" onStop={onStop} status="running" />)
    expect(screen.queryByRole('button', { name: '发送（Enter）' })).toBeNull()
    const stop = screen.getByRole('button', { name: '停止' })
    // Cherry's CirclePause: a round red icon button.
    expect(stop.className).toContain('text-[color:var(--danger)]')
    fireEvent.click(stop)
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('carries the card placeholder copy (card U9; copy revised by card U10 to Cherry 源文案)', () => {
    render(<Composer {...base} />)
    expect((screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement).placeholder).toBe(
      '输入消息，输入 / 选择工具或操作，输入 @ 引用文件或会话',
    )
  })
})
