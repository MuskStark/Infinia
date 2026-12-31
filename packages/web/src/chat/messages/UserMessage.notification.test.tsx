import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { UserMessage } from './UserMessage.js'

/**
 * R171 后台任务通知的渲染 (specs/web/SPEC.md E294, 2026-12-30 安全审查补): a
 * user-message entry whose turn carried `origin:"notification"` (the
 * background-task completion wake, specs/turn R42) renders as a notification
 * entry — `data-notification="true"` plus the i18n label row above the
 * bubble — while a typed user message renders exactly as before.
 */

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

describe('UserMessage notification origin (R171/E294)', () => {
  it('a notification turn shows the label row and data attributes', () => {
    render(<UserMessage text="<task-notification>…</task-notification>" notification />)
    const root = document.querySelector('[data-part="user-message"]')
    expect(root?.getAttribute('data-notification')).toBe('true')
    const label = document.querySelector('[data-part="user-message-origin"]')
    expect(label?.textContent).toBe('后台任务通知')
    expect(document.querySelector('[data-part="user-message-bubble"]')?.textContent).toContain(
      '<task-notification>',
    )
  })

  it('a typed user message renders without the label or attribute', () => {
    render(<UserMessage text="帮我看看这个仓库" />)
    expect(document.querySelector('[data-part="user-message"]')?.getAttribute('data-notification')).toBeNull()
    expect(document.querySelector('[data-part="user-message-origin"]')).toBeNull()
  })
})
