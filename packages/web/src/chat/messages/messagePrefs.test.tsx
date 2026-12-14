// Card U21 (specs/web/SPEC.md R151 · E270): the 消息设置 preferences act on
// the rendered transcript — reasoning default expansion, message style,
// Markdown-rendered user messages, long-message collapsing, the serif flag
// on the list root and the anchor rail. Uses the shared message-list harness
// (the injected renderer is the trivial <pre>).
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { useChatPrefsStore, type ChatPrefs } from '../../state/chatPrefs.js'
import {
  createFeed,
  messageCompleted,
  messageDelta,
  messageStarted,
  turnCompleted,
  turnStartedWithInput,
} from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
})

/** Sets one preference inside React's act (no fireEvent here). */
function setPref(patch: Partial<ChatPrefs>): void {
  act(() => {
    useChatPrefsStore.getState().setPrefs(patch)
  })
}

describe('message preferences (U21 · R151)', () => {
  it('思考内容自动折叠 on (default) keeps reasoning collapsed; off expands it', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '第一问'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '思考内容'),
      messageCompleted('t_1', 'm_1', 'reasoning', { durationMs: 2000 }),
      messageStarted('t_1', 'm_2', 'text'),
      messageDelta('t_1', 'm_2', 'text', '回答正文'),
      messageCompleted('t_1', 'm_2', 'text'),
      turnCompleted('t_1'),
    )
    const block = feed.container().querySelector('[data-part="reasoning"]')
    expect(block).not.toBeNull()
    expect(block?.querySelector('button')?.getAttribute('aria-expanded')).toBe('false')

    setPref({ thoughtAutoCollapse: false })
    expect(feed.container().querySelector('[data-part="reasoning"] button')?.getAttribute('aria-expanded')).toBe('true')
  })

  it('消息样式=简洁 drops the bubble; the default keeps it', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStartedWithInput('t_1', '一条消息'))
    const message = feed.container().querySelector('[data-part="user-message"]')
    expect(message?.getAttribute('data-style')).toBe('bubble')
    const bubble = feed.container().querySelector('[data-part="user-message-bubble"]')
    expect(bubble?.className).toContain('bg-[color:var(--bg-muted)]')

    setPref({ messageStyle: 'plain' })
    expect(feed.container().querySelector('[data-part="user-message"]')?.getAttribute('data-style')).toBe('plain')
    expect(
      feed.container().querySelector('[data-part="user-message-bubble"]')?.className,
    ).not.toContain('bg-[color:var(--bg-muted)]')
  })

  it('Markdown 渲染输入消息 swaps the raw text for the injected renderer', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStartedWithInput('t_1', '# 标题'))
    // Off (default): the raw text rides the bubble directly.
    expect(feed.container().querySelector('[data-part="user-message-bubble"] pre')).toBeNull()
    expect(feed.container().querySelector('[data-part="user-message-bubble"]')?.textContent).toBe('# 标题')

    setPref({ markdownInput: true })
    // On: the injected renderer's node replaces the raw text.
    expect(feed.container().querySelector('[data-part="user-message-bubble"] pre')).not.toBeNull()
  })

  it('默认展开长用户消息 off collapses a long message behind 展开; on shows it in full', () => {
    const long = '这是一条很长的消息。'.repeat(60) // 600 chars > the 400 threshold
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStartedWithInput('t_1', long))
    const bubble = () => feed.container().querySelector('[data-part="user-message-bubble"]')
    // Off (default): truncated with the toggle.
    expect(bubble()?.textContent?.length).toBeLessThan(long.length)
    fireEvent.click(screen.getByRole('button', { name: '展开' }))
    expect(bubble()?.textContent).toContain(long.slice(-10))
    expect(screen.getByRole('button', { name: '收起' })).toBeTruthy()

    setPref({ expandLongUserMessages: true })
    expect(bubble()?.textContent).toContain(long.slice(-10))
    expect(screen.queryByRole('button', { name: '展开' })).toBeNull()
  })

  it('使用衬线字体 flags the list root for the serif rules', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStartedWithInput('t_1', '问'))
    expect(feed.container().querySelector('[data-part="message-list"]')?.getAttribute('data-serif')).toBeNull()

    setPref({ serifFont: true })
    expect(feed.container().querySelector('[data-part="message-list"]')?.getAttribute('data-serif')).toBe('true')
  })

  it('对话锚点 renders a rail with one stop per user message and scrolls on click', () => {
    const scrollIntoView = vi.fn()
    const prototype = HTMLElement.prototype as unknown as { scrollIntoView?: unknown }
    const original = prototype.scrollIntoView
    prototype.scrollIntoView = scrollIntoView
    try {
      const feed = createFeed()
      feed.mount()
      feed.feed(turnStartedWithInput('t_1', '第一问'), turnCompleted('t_1'), turnStartedWithInput('t_2', '第二问'))
      // none (default): no rail.
      expect(feed.container().querySelector('[data-part="message-anchor-rail"]')).toBeNull()

      setPref({ navigation: 'anchor' })
      const rail = feed.container().querySelector('[data-part="message-anchor-rail"]')
      expect(rail).not.toBeNull()
      const stops = rail?.querySelectorAll('[data-part="message-anchor"]') ?? []
      expect(stops.length).toBe(2)
      fireEvent.click(stops[1]!)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
    } finally {
      if (original !== undefined) prototype.scrollIntoView = original
      else delete prototype.scrollIntoView
    }
  })
})
