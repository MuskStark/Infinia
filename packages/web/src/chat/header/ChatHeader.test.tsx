/*
 * ChatHeader row presentation (card U-B, 2026-12-14): the top-bar entries
 * take Cherry's ConversationTopBarPortal geometry (28px high, 6px side
 * padding, 6px apart) with ComposerControlScaffolding's tone (12px medium
 * foreground labels, muted icons/chevrons); the session title is plain text
 * — the decorative caret opened nothing and is gone — and without a session
 * the right side renders nothing instead of inert placeholder buttons. The
 * component lives in chat/layout; these tests sit with the other header
 * tests because card U-B owns the header row.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'

import { initI18n } from '../../i18n/index.js'
import { ChatHeader } from '../layout/ChatHeader.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

function setup(overrides: Partial<Parameters<typeof ChatHeader>[0]> = {}): Element {
  render(
    <ChatHeader
      title="修复登录页暗色对比度"
      modelLabel="GPT-5"
      sandbox="workspace-write"
      workspaceName={null}
      {...overrides}
    />,
  )
  const header = document.querySelector('[data-slot="chat-header"]')
  if (header === null) throw new Error('chat header did not render')
  return header
}

describe('ChatHeader (card U-B)', () => {
  it('leaves no caret after the plain-text session title', () => {
    const header = setup()
    const crumb = header.querySelector('[data-slot="chat-crumb"]')
    if (crumb === null) throw new Error('chat crumb did not render')
    // Plain text: the decorative chevron is gone (a control that opens
    // nothing must not look like a menu).
    expect(crumb.querySelector('svg')).toBeNull()
    const title = header.querySelector('[data-slot="chat-title"]')
    if (title === null) throw new Error('chat title did not render')
    expect(screen.getByRole('heading', { name: '修复登录页暗色对比度' })).not.toBeNull()
    expect(title.textContent).toBe('修复登录页暗色对比度')
    // Same 13px medium and same max width as before the caret came off.
    expect(title.className).toContain('text-[length:var(--fs-13)]')
    expect(title.className).toContain('font-medium')
    expect(title.className).toContain('max-w-[24ch]')
  })

  it('styles the entries as 28px Cherry entries with medium foreground labels', () => {
    const header = setup()
    for (const slot of ['model-entry', 'sandbox-entry', 'workspace-entry']) {
      const entry = header.querySelector(`[data-slot="${slot}"]`)
      if (entry === null) throw new Error(`${slot} did not render`)
      expect(entry.className).toContain('h-[28px]')
      expect(entry.className).toContain('px-1.5')
      expect(entry.className).toContain('font-medium')
      expect(entry.className).toContain('text-[color:var(--text)]')
      // Icons and chevrons ride one muted step; the old --text-3 tone is gone.
      expect(entry.querySelector('[class*="--text-2"]')).not.toBeNull()
      expect(entry.innerHTML).not.toContain('--text-3')
    }
    // Entries sit 6px apart (Cherry gap-1.5).
    expect(header.className).toContain('gap-1.5')
  })

  it('renders nothing on the right side when there is no session', () => {
    const header = setup()
    expect(header.querySelector('[data-slot="header-actions"]')).toBeNull()
    expect(header.querySelector('button[disabled]')).toBeNull()
  })

  it('keeps a working sidebar-panel toggle without a session', () => {
    const toggle: ReactNode = <button type="button">面板</button>
    const header = setup({ workspaceToggle: toggle })
    const actions = header.querySelector('[data-slot="header-actions"]')
    if (actions === null) throw new Error('header actions did not render')
    expect(actions.querySelector('button')).not.toBeNull()
  })
})
