// E63 (specs/web/SPEC.md R40 〔2026-12-04 补〕+ R84 〔2026-12-05 补，卡 U4〕,
// revised by R127 〔2026-12-11 补，卡 R9.3〕) structural acceptance in jsdom:
// the chat page's height chain is bounded so the transcript scrolls in its
// own container and ends above the composer — asserted on the structural
// classes and the container ordering (messages region before the composer,
// composer not nested inside the scroll region). R84's 520px composer slot
// became one centred narrow column shared by the transcript and the composer
// (`max-w-[calc(var(--chat-w)_+_3rem)]`, 24px side padding) with the
// AI-generated caption below it, and the workspace entry rides the header.
// The real geometry was measured in the browser before/after (card report);
// jsdom has no layout, so classes + ordering are the testable contract here.
import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { initialView } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { LIST_PROPS } from '../messages/harness.js'
import { MessageList } from '../messages/MessageList.js'
import { AssistantFrameHeader, AssistantMessage } from '../messages/AssistantMessage.js'
import { UserMessage } from '../messages/UserMessage.js'
import { ChatLayout } from './ChatLayout.js'

beforeAll(async () => {
  await initI18n()
})

const BASE = {
  sessionId: 's_1',
  title: '测试会话',
  modelLabel: 'm-1',
  sandbox: 'workspace-write',
  workspaceName: null,
} as const

describe('chat layout bounds (specs/web R40)', () => {
  it('bounds the chat page to the viewport minus the tab bar so the page never outgrows it (E63)', () => {
    const { container } = render(<ChatLayout {...BASE} />)
    const page = container.querySelector('[data-slot="chat-page"]')
    if (page === null) throw new Error('chat page root missing')
    // The transcript/composer overlap (fix R40) came from an unbounded
    // height chain: the page grew with its content and the sticky composer
    // floated over it. These classes cap the page at the viewport minus the
    // tab bar and clip the rest (Tailwind spells the calc spaces with `_`).
    // Card U19 (R119): the cap divides by --app-zoom so the browser CSS-zoom
    // fallback (which resolves dvh unzoomed) keeps the cap inside the shell;
    // with --app-zoom at 1 the expression is the old one.
    // R126 ④ (card R9.2): the shell also reserves the rounded panel's
    // --shell-inset below the band, so the cap subtracts it too.
    expect(page.className).toContain('max-h-[calc((100dvh_-_var(--tabbar-h)_-_var(--shell-inset))/var(--app-zoom,1))]')
    expect(page.className).toContain('overflow-hidden')
  })

  it('orders the transcript above the composer with an internal scroll region (E63)', () => {
    const { container } = render(
      <ChatLayout
        {...BASE}
        messages={<p>正文</p>}
        composer={<div data-testid="composer-slot">输入区</div>}
      />,
    )
    const messages = container.querySelector('[data-slot="messages"]')
    if (messages === null) throw new Error('messages region missing')
    // The transcript scrolls under its own container. V-V: the region sits
    // inside a `relative` bounded wrapper (min-h-0 flex-1) — the stage the
    // floating scroll-to-bottom layer anchors to, whose bottom edge is the
    // transcript's, just above the composer — and the region fills it.
    const stage = messages.parentElement
    expect(stage?.className).toContain('relative')
    expect(stage?.className).toContain('flex-1')
    expect(stage?.className).toContain('min-h-0')
    expect(messages.className).toContain('h-full')
    expect(messages.className).toContain('overflow-y-auto')
    const composer = container.querySelector('[data-testid="composer-slot"]')
    if (composer === null) throw new Error('composer slot missing')
    // The composer is a sibling BELOW the messages region — never inside it.
    expect(composer.closest('[data-slot="messages"]')).toBeNull()
    expect(
      messages.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})

// Card U10 (specs/web R102) put the 24px side padding on the messages scroll
// region itself; R127 ① (card R9.3) moves it onto the narrow column — the
// scroll region is now unpadded so the scrollbar hugs the panel's right edge
// OUTSIDE the column, and the transcript column
// ([data-part="message-list"]) carries the 24px instead. jsdom has no
// layout, so the testable contract is structural: every frame stays a
// descendant of the scroll region, and the column owning the padding wraps
// the transcript (asserted in the narrow-column describe below).
describe('transcript column padding (specs/web R102 → R127, card R9.3)', () => {
  it('leaves the messages scroll region unpadded so the scrollbar sits outside the column (E244)', () => {
    const { container } = render(
      <ChatLayout {...BASE} messages={<p>正文</p>} composer={<div data-testid="composer-slot">输入区</div>} />,
    )
    const messages = container.querySelector('[data-slot="messages"]')
    if (messages === null) throw new Error('messages region missing')
    // R127 ① (E244): no horizontal padding on the region — the column
    // ([data-part="message-list"]) owns the 24px now. V-V: the region fills
    // its bounded stage wrapper (h-full) and scrolls internally.
    expect(messages.className).not.toContain('px-6')
    const stage = messages.parentElement
    expect(stage?.className).toContain('flex-1')
    expect(stage?.className).toContain('min-h-0')
    expect(messages.className).toContain('h-full')
    expect(messages.className).toContain('overflow-y-auto')
  })

  it('renders every message frame inside the scroll region (E196 containment)', () => {
    const { container } = render(
      <ChatLayout
        {...BASE}
        messages={
          <>
            <div data-part="user-message" />
            <article data-part="assistant-frame" />
          </>
        }
      />,
    )
    const messages = container.querySelector('[data-slot="messages"]')
    if (messages === null) throw new Error('messages region missing')
    const userMessage = container.querySelector('[data-part="user-message"]')
    const frame = container.querySelector('[data-part="assistant-frame"]')
    if (userMessage === null || frame === null) throw new Error('frames missing')
    // Both frame kinds are DESCENDANTS of the scroll region — the narrow
    // column's padding box insets them; nothing renders as its sibling.
    expect(userMessage.closest('[data-slot="messages"]')).toBe(messages)
    expect(frame.closest('[data-slot="messages"]')).toBe(messages)
  })
})

describe('composer chrome (specs/web R84 → R127, card R9.3)', () => {
  it('lays the composer slot on the shared narrow column with the AI caption after it (E244)', () => {
    const { container } = render(
      <ChatLayout {...BASE} composer={<div data-testid="composer-slot">输入区</div>} />,
    )
    const slot = container.querySelector('[data-testid="composer-slot"]')
    if (slot === null) throw new Error('composer slot missing')
    const wrapper = slot.parentElement
    if (wrapper === null) throw new Error('composer wrapper missing')
    // R127 ①② (E244): the slot's outer layer is the narrow column itself —
    // same classes as the transcript column, no 520px cap any more.
    expect(wrapper.getAttribute('data-part')).toBe('chat-composer-column')
    expect(wrapper.className).toContain('mx-auto')
    expect(wrapper.className).toContain('max-w-[calc(var(--chat-w)_+_3rem)]')
    expect(wrapper.className).not.toContain('max-w-[520px]')
    // The caption is a sibling AFTER the composer wrapper (below it), never
    // inside the composer component.
    const caption = container.querySelector('[data-part="composer-disclaimer"]')
    if (caption === null) throw new Error('composer disclaimer missing')
    expect(caption.textContent).toBe('内容由 AI 生成，仅供参考')
    expect(wrapper.contains(caption)).toBe(false)
    expect(
      wrapper.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})

describe('header row (specs/web R83, card U4)', () => {
  it('renders the workspace entry with the unbound placeholder when no name is bound (E173)', () => {
    const { container } = render(<ChatLayout {...BASE} workspaceName={null} />)
    const entry = container.querySelector('[data-slot="workspace-entry"]')
    if (entry === null) throw new Error('workspace entry missing')
    expect(entry.textContent).toContain('不使用工作目录')
  })

  it('renders the bound workspace name in the entry (E173)', () => {
    const { container } = render(<ChatLayout {...BASE} workspaceName="ws" />)
    const entry = container.querySelector('[data-slot="workspace-entry"]')
    if (entry === null) throw new Error('workspace entry missing')
    expect(entry.textContent).toContain('ws')
  })

  // R106 (card U14): the list-bar collapse toggle is gone — the header row
  // starts with the session crumb and offers no 收起/展开列表栏 control.
  it('renders no list-bar collapse toggle in the header (R106)', () => {
    render(<ChatLayout {...BASE} />)
    expect(screen.queryByRole('button', { name: '收起列表栏' })).toBeNull()
    expect(screen.queryByRole('button', { name: '展开列表栏' })).toBeNull()
    // The crumb leads the row: the first header element is the title.
    const header = document.querySelector('[data-slot="chat-header"]')
    if (header === null) throw new Error('chat header missing')
    expect(header.querySelector('[data-slot="chat-title"]')).not.toBeNull()
  })
})

// E244 (specs/web R127, card R9.3): messages and the composer share one
// centred narrow column — `mx-auto w-full max-w-[calc(var(--chat-w)_+_3rem)]
// box-border px-6` (content width --chat-w = 800px, 24px each side, Cherry's
// NarrowLayout withSidePadding). The message-list root IS the column (no
// separate chat-column element, list padding 6px top / 12px bottom), the
// composer slot's outer layer carries the same classes, the composer box
// drops the 772px cap and the strong border, and the disclaimer sits under
// it at 11px/16px with 6px above and 10px below — nothing renders below it.
describe('chat narrow column (specs/web R127, card R9.3)', () => {
  it('narrows the transcript and the composer onto the same column (E244)', () => {
    const { container } = render(
      <ChatLayout {...BASE} messages={<MessageList {...LIST_PROPS} view={initialView} />} />,
    )
    const messages = container.querySelector('[data-slot="messages"]')
    if (messages === null) throw new Error('messages region missing')
    expect(messages.className).not.toContain('px-6')
    const list = container.querySelector('[data-part="message-list"]')
    if (list === null) throw new Error('message list missing')
    // Tailwind spells the calc spaces with `_`.
    expect(list.className).toContain('mx-auto')
    expect(list.className).toContain('max-w-[calc(var(--chat-w)_+_3rem)]')
    expect(list.className).toContain('box-border')
    expect(list.className).toContain('px-6')
    expect(list.className).toContain('pt-1.5')
    expect(list.className).toContain('pb-3')

    const composer = container.querySelector('[data-slot="composer"]')
    if (composer === null) throw new Error('composer box missing')
    expect(composer.className).toContain('w-full')
    expect(composer.className).not.toContain('max-w-[772px]')
    expect(composer.className).toContain('border-[color:var(--border)]')
    expect(composer.className).not.toContain('border-[color:var(--border-strong)]')

    const column = container.querySelector('[data-part="chat-composer-column"]')
    if (column === null) throw new Error('composer column missing')
    expect(column.className).toContain('mx-auto')
    expect(column.className).toContain('max-w-[calc(var(--chat-w)_+_3rem)]')
    expect(column.className).toContain('box-border')
    expect(column.className).toContain('px-6')
    expect(column.className).not.toContain('max-w-[520px]')

    const caption = container.querySelector('[data-part="composer-disclaimer"]')
    if (caption === null) throw new Error('composer disclaimer missing')
    expect(caption.className).toContain('pt-1.5')
    expect(caption.className).toContain('pb-2.5')
    expect(caption.className).toContain('text-[11px]')
    expect(caption.className).toContain('leading-4')
    expect(caption.className).not.toContain('py-1')
  })

  // R127 ③ (E244 And): user bubble, assistant body, assistant name and the
  // composer input all set 14px type.
  it('sets message and composer type to 14px (E244)', () => {
    const { container } = render(
      <ChatLayout
        {...BASE}
        messages={
          <>
            <UserMessage text="把登录页的暗色对比度修一下" />
            <AssistantFrameHeader name="Infinia" />
            <AssistantMessage body={<p>先看一下现状。</p>} />
          </>
        }
      />,
    )
    const bubble = screen.getByText('把登录页的暗色对比度修一下')
    expect(bubble.className).toContain('text-[length:var(--fs-14)]')
    const name = screen.getByText('Infinia')
    expect(name.className).toContain('text-[length:var(--fs-14)]')
    const body = container.querySelector('[data-part="assistant-message"]')?.firstElementChild
    if (body === null || body === undefined) throw new Error('assistant body missing')
    expect(body.className).toContain('text-[length:var(--fs-14)]')
    const input = container.querySelector('[data-slot="composer-input"]')
    if (input === null) throw new Error('composer input missing')
    expect(input.className).toContain('text-[length:var(--fs-14)]')
  })
})
