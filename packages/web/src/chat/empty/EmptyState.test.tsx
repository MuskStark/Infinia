// Card F2.2 acceptance; card U4 rewrote the empty state to the Cherry
// reference welcome (specs/web R84, E174): a centred rounded app-logo tile
// above one invitation heading. The ported upstream shell
// (data-testid="conversation-greeting") stays pinned so the ported greeting
// framing is observable. The pre-U4 API (workspace note, suggestion cards,
// time-of-day greeting, R27 button) is gone — R80's title-band「＋」owns the
// new-session action now.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { EmptyState } from './EmptyState.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('welcome empty state (specs/web R84)', () => {
  it('renders the rounded app-logo tile above the invitation heading', () => {
    const { container } = render(<EmptyState />)
    // The ported greeting shell is still pinned.
    expect(container.querySelector('[data-testid="conversation-greeting"]')).not.toBeNull()
    expect(container.querySelector('[data-part="empty-logo"]')).not.toBeNull()
    expect(screen.getByText('今天想做点什么？')).toBeTruthy()
  })

  it('renders the pre-U4 furniture no more', () => {
    const { container } = render(<EmptyState />)
    // No time-of-day greeting, no workspace note, no suggestion cards, no
    // 开始新对话 button — the reference welcome is logo + one line only.
    expect(screen.queryByText(/早上好|下午好|晚上好/)).toBeNull()
    expect(screen.queryByText(/当前工作区/)).toBeNull()
    expect(screen.queryByRole('button', { name: '开始新对话' })).toBeNull()
    expect(container.querySelectorAll('[data-part="empty-suggestion"]')).toHaveLength(0)
  })
})
