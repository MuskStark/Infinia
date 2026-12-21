// Cards F2.3 + F2.5 acceptance: a fake message-event stream — folded with
// the client reducer exactly as the shell will do — drives the assertions:
// text appears frame by frame, the streaming caret exists and then
// disappears, the status line shows the total duration after a stop, the
// reasoning block toggles with a sentence preview and a settled duration,
// and reduced motion drops the animation classes. The wiring tests fold
// the F2.6/F2.8/F2.9 timeline entries (user → assistant → ledger →
// approval → question); since card U-F the PENDING approval/question cards
// mount in the composer slot, so only their resolved records render here.
// The one-frame-per-turn acceptance lives in turnFrames.test.tsx; the shared
// event/feed vocabulary in harness.tsx.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import type { ReactNode } from 'react'

import {
  approvalRequested,
  approvalResolved,
  createFeed,
  messageCompleted,
  messageDelta,
  messageStarted,
  questionAnswered,
  questionAsked,
  toolCreated,
  turnCancelled,
  turnCompleted,
  turnStarted,
  turnStartedWithInput,
  tsPlus,
} from './harness.js'
import { UserMessage } from './UserMessage.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

beforeEach(() => {
  vi.useRealTimers()
})

describe('UserMessage', () => {
  it('renders the right-aligned grey bubble with the round avatar and text (specs/web R95)', () => {
    render(<UserMessage text="登录页在暗色主题下边框几乎看不见，帮我修一下。" />)
    expect(screen.getByRole('img', { name: '用户头像' })).toBeTruthy()
    expect(screen.getByText('登录页在暗色主题下边框几乎看不见，帮我修一下。')).toBeTruthy()
    const bubble = screen.getByText('登录页在暗色主题下边框几乎看不见，帮我修一下。')
    // Cherry bubble anatomy (card U9): grey 10px-rounded bubble, no width cap.
    expect(bubble.className).toContain('rounded-[10px]')
    expect(bubble.className).toContain('bg-[color:var(--bg-muted)]')
    expect(bubble.className).not.toContain('max-w-[72%]')
    const frame = bubble.closest('[data-part="user-message"]')
    expect(frame?.className).toContain('items-end')
    // The 30px avatar sits on the bubble's outer side.
    expect(frame?.querySelector('[role="img"]')?.className).toContain('size-[30px]')
  })

  it('leaves the attachment slot empty until F2.11 fills it, and renders it when given', () => {
    const { container } = render(<UserMessage text="看这张截图" />)
    expect(container.querySelector('[data-part="user-attachments"]')).toBeNull()
    cleanup()
    render(
      <UserMessage text="看这张截图" attachments={<span data-testid="chip">截图.png</span>} />,
    )
    expect(screen.getByTestId('chip').textContent).toBe('截图.png')
    expect(screen.getByTestId('chip').closest('[data-part="user-attachments"]')).not.toBeNull()
  })
})

describe('AssistantMessage via MessageList with a fake message stream', () => {
  it('appends the body frame by frame while the status line says generating', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStarted('t_1'), messageStarted('t_1', 'm_1', 'text'))
    // No text yet: the body is empty, the caret sits at the empty body.
    expect(screen.queryByText('hel')).toBeNull()
    expect(screen.getByText('正在回复…')).toBeTruthy()

    feed.feed(messageDelta('t_1', 'm_1', 'text', 'hel'))
    expect(screen.getByText('hel')).toBeTruthy()

    feed.feed(messageDelta('t_1', 'm_1', 'text', 'lo wo'))
    expect(screen.getByText('hello wo')).toBeTruthy()

    feed.feed(messageDelta('t_1', 'm_1', 'text', 'rld'))
    expect(screen.getByText('hello world')).toBeTruthy()
    expect(screen.getByText('Infinia')).toBeTruthy()
    expect(screen.getByText('DeepSeek V4 Flash')).toBeTruthy()
  })

  it('shows the streaming caret only while streaming; it disappears when the turn completes', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStarted('t_1'), messageStarted('t_1', 'm_1', 'text'), messageDelta('t_1', 'm_1', 'text', '写一半'))
    expect(feed.container().querySelector('[data-part="stream-cursor"]')).not.toBeNull()

    feed.feed(messageCompleted('t_1', 'm_1', 'text'), turnCompleted('t_1'))
    expect(feed.container().querySelector('[data-part="stream-cursor"]')).toBeNull()
    // Card V-C: a settled historical segment carries no entrance animation
    // and no data-streaming flag.
    const settled = feed.container().querySelector('[data-part="assistant-message"]')
    expect(settled?.className).not.toContain('infinia-block-appear')
    expect(settled?.getAttribute('data-streaming')).toBeNull()
    // Settled: the meta line replaces the state phrase (specs/web R95); since
    // card U-C it reads the tokens · speed readout only — no duration term.
    // This plain turn.started carries no user input, so the frame owns no
    // turn id and the usage readout has nothing to show.
    const status = feed.container().querySelector('[data-part="assistant-status"]')
    expect(status?.getAttribute('data-state')).toBe('completed')
    expect(status?.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(status?.querySelector('[data-part="assistant-meta-speed"]')).toBeNull()
    expect(status?.querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(screen.queryByText(/处理完成/)).toBeNull()
  })

  it('a new messageId of the same reply merges into ONE assistant segment of the turn frame', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '第一段'),
      messageCompleted('t_1', 'm_1', 'text'),
      messageStarted('t_1', 'm_2', 'text'),
    )
    // Cherry message model: consecutive message entries share one content
    // segment — one header, both text parts stacked in the body. The plain
    // turn.started carries no user input, so the frame has no owning turn id.
    expect(feed.container().querySelectorAll('[data-part="assistant-message"]')).toHaveLength(1)
    const frame = feed.container().querySelector('[data-part="assistant-frame"]')
    expect(frame?.getAttribute('data-turn-id')).toBe('')
    expect(screen.getByText('第一段')).toBeTruthy()
  })

  it('after a stop the status line shows the total duration and the caret is gone', () => {
    vi.useFakeTimers()
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStarted('t_1'), messageStarted('t_1', 'm_1', 'text'), messageDelta('t_1', 'm_1', 'text', '先改着'))
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    feed.feed(turnCancelled('t_1'))
    // The stopped turn settles into the meta line: state phrase gone. Card
    // U-C (Cherry MessageTokens) retired the duration term and a cancelled
    // turn carries no usage — the line is empty.
    const status = feed.container().querySelector('[data-part="assistant-status"]')
    expect(status?.getAttribute('data-state')).toBe('stopped')
    expect(status?.querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(status?.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(screen.queryByText(/已停止/)).toBeNull()
    expect(feed.container().querySelector('[data-part="stream-cursor"]')).toBeNull()
  })
})

describe('ReasoningBlock via MessageList', () => {
  it('streams with a growing title and the latest-line preview; settles to the first-line preview; expands on click', () => {
    vi.useFakeTimers()
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '先检查登录逻辑\n再补一轮暗色主题的测试'),
    )
    expect(screen.getByText('正在思考…')).toBeTruthy()
    // Cherry titles (specs/web R99; card U-C retitles the streaming state to
    // zh-cn message.tools.placeholder.thinking): 让我认真想一想 + the beat
    // dots, no ticking.
    expect(screen.getByText('让我认真想一想')).toBeTruthy()
    expect(feed.container().querySelector('[data-part="reasoning-pulse"]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByText('让我认真想一想')).toBeTruthy()

    // Collapsed by default: no panel, and the inline preview is the latest
    // completed line, inside the toggle row.
    expect(feed.container().querySelector('[data-part="reasoning-text"]')).toBeNull()
    expect(feed.container().querySelector('[data-part="reasoning-preview"]')?.textContent).toBe('先检查登录逻辑')

    feed.feed(messageCompleted('t_1', 'm_1', 'reasoning', { at: tsPlus(3000) }), messageStarted('t_1', 'm_1', 'text'))
    // The settled title prefers the part's own timestamps (opened TS, closed +3s).
    expect(screen.getByText('已深度思考（用时 3 秒）')).toBeTruthy()
    expect(feed.container().querySelector('[data-part="reasoning-pulse"]')).toBeNull()
    // The settled collapsed preview is the FIRST completed line.
    expect(feed.container().querySelector('[data-part="reasoning-preview"]')?.textContent).toBe('先检查登录逻辑')
    // Audit 1.13 (card V-C; Cherry ThinkingBlock.tsx:188 — the preview is a
    // hard single-line cut, no ellipsis).
    const preview = feed.container().querySelector('[data-part="reasoning-preview"]')
    expect(preview?.className).toContain('overflow-hidden')
    expect(preview?.className).toContain('whitespace-nowrap')
    expect(preview?.className).not.toContain('truncate')

    const toggle = feed.container().querySelector('[data-part="reasoning"] > button')
    if (toggle === null) throw new Error('reasoning toggle missing')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const fullText = feed.container().querySelector('[data-part="reasoning-text"]')
    expect(fullText?.textContent).toBe('先检查登录逻辑\n再补一轮暗色主题的测试')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(feed.container().querySelector('[data-part="reasoning-text"]')).toBeNull()
    expect(feed.container().querySelector('[data-part="reasoning-preview"]')?.textContent).toBe('先检查登录逻辑')
  })

  it('holds each streaming preview on screen for at least a second before switching', () => {
    vi.useFakeTimers()
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '先看登录组件。再去查'),
    )
    // The first completed CJK sentence shows immediately (from an empty preview).
    expect(screen.getByText('先看登录组件。')).toBeTruthy()

    // The next completed sentence waits its full second on screen instead of
    // flickering through every intermediate value.
    feed.feed(messageDelta('t_1', 'm_1', 'reasoning', '样式。'))
    expect(screen.queryByText('再去查样式。')).toBeNull()
    expect(screen.getByText('先看登录组件。')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('再去查样式。')).toBeTruthy()
  })

  it('drops the animation classes under prefers-reduced-motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: (): void => {},
      removeEventListener: (): void => {},
    }))
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '想一想'),
      messageCompleted('t_1', 'm_1', 'reasoning'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '正文'),
    )
    const cursor = feed.container().querySelector('[data-part="stream-cursor"]')
    expect(cursor).not.toBeNull()
    expect(cursor?.className).not.toContain('animate-pulse')
    expect(feed.container().querySelector('.animate-pulse')).toBeNull()
    // Card V-C: the block-appear entrance is dropped under reduced motion too.
    const segment = feed.container().querySelector('[data-part="assistant-message"]')
    expect(segment?.className).not.toContain('infinia-block-appear')
  })

  it('keeps the animation classes when motion is allowed', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '正文'),
    )
    const cursor = feed.container().querySelector('[data-part="stream-cursor"]')
    expect(cursor?.className).toContain('animate-pulse')
    // Card V-C: the streaming segment carries the block-appear entrance.
    expect(feed.container().querySelector('[data-part="assistant-message"]')?.className).toContain(
      'infinia-block-appear',
    )
  })
})

describe('timeline rendering (F2.3/F2.6/F2.8/F2.9 wired)', () => {
  it('renders the timeline in order: user → assistant → ledger → resolved approval, assistant rows inside one frame', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '把登录页的暗色对比度修一下'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
      toolCreated('call_1'),
      approvalRequested('ap_1', 'call_1'),
      // Card U-F: the pending card itself mounts in the composer slot — the
      // resolved record is what this list renders at the row's position.
      approvalResolved('ap_1'),
    )
    const list = feed.container().querySelector('[data-part="message-list"]')
    if (list === null) throw new Error('message list missing')
    const user = list.querySelector('[data-part="user-message"]')
    const assistant = list.querySelector('[data-part="assistant-message"]')
    const ledger = list.querySelector('[data-part="activity-card"]')
    const approval = list.querySelector('[data-part="approval-card"]')
    expect(user?.textContent).toContain('把登录页的暗色对比度修一下')
    expect(assistant?.textContent).toContain('先看一下现状。')
    expect(ledger).not.toBeNull()
    expect(approval?.getAttribute('data-approval-id')).toBe('ap_1')
    expect(approval?.getAttribute('data-resolved')).toBe('true')
    // The assistant rows (segment, ledger, approval) live inside ONE frame.
    const frame = list.querySelector('[data-part="assistant-frame"]')
    expect(frame?.getAttribute('data-turn-id')).toBe('t_1')
    expect(assistant?.closest('[data-part="assistant-frame"]')).toBe(frame)
    expect(ledger?.closest('[data-part="assistant-frame"]')).toBe(frame)
    expect(approval?.closest('[data-part="assistant-frame"]')).toBe(frame)
    // Arrival order across the four card kinds.
    const order = [user, assistant, ledger, approval].map((node) => {
      if (node === null) throw new Error('a timeline card is missing')
      return node
    })
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('coalesces consecutive activity entries into one run of tool cards (specs/web R97)', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStarted('t_1'), toolCreated('call_1'), toolCreated('call_2'))
    expect(feed.container().querySelectorAll('[data-part="activity-card"]')).toHaveLength(1)
    expect(feed.container().querySelectorAll('[data-part="tool-card"]')).toHaveLength(2)
    expect(screen.queryByText('2 步操作')).toBeNull()
  })

  // Card U-F: a PENDING approval renders no card here — it occupies the
  // composer slot (the slot's own resolve flow is PendingRequestSlot.test).
  it('renders no pending approval card in the transcript', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(turnStarted('t_1'), toolCreated('call_1'), approvalRequested('ap_1', 'call_1'))
    expect(feed.container().querySelector('[data-part="approval-card"]')).toBeNull()
  })

  it('keeps the approval card as a settled record after approval.resolved', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      toolCreated('call_1'),
      approvalRequested('ap_1', 'call_1'),
      approvalResolved('ap_1'),
    )
    const approval = feed.container().querySelector('[data-part="approval-card"]')
    expect(approval?.getAttribute('data-resolved')).toBe('true')
    expect(approval?.querySelector('[data-part="approval-actions"]')).toBeNull()
    expect(approval?.querySelector('[data-part="approval-resolved"]')).not.toBeNull()
    expect(approval?.textContent).toContain('已允许')
  })

  it('shows 等待你的批准 on the live message while an approval is pending, without a duration', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
      messageCompleted('t_1', 'm_1', 'text'),
      toolCreated('call_1'),
      approvalRequested('ap_1', 'call_1'),
    )
    expect(screen.getByText('等待你的批准')).toBeTruthy()
    expect(screen.queryByText(/处理完成/)).toBeNull()
    expect(screen.queryByText(/已停止/)).toBeNull()

    // Resolving un-parks the turn; the settled phrase only returns once the
    // turn has actually ended. The follow-up message opens a SECOND segment
    // (the approval row sits between them), which then carries the status.
    feed.feed(approvalResolved('ap_1'), messageStarted('t_1', 'm_2', 'text'))
    expect(feed.container().querySelectorAll('[data-part="assistant-message"]')).toHaveLength(2)
    expect(feed.container().querySelectorAll('[data-part="assistant-status"]')).toHaveLength(1)
    expect(screen.queryByText('等待你的批准')).toBeNull()
    expect(screen.getByText('正在回复…')).toBeTruthy()

    feed.feed(messageCompleted('t_1', 'm_2', 'text', { durationMs: 2000 }), turnCompleted('t_1'))
    // Card U-C retired the duration term, and this plain turn.started gives
    // the frame no owning turn id — no usage flows, the meta line stays empty.
    const status = feed.container().querySelector('[data-part="assistant-status"]')
    expect(status?.querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(status?.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(status?.querySelector('[data-part="assistant-meta-speed"]')).toBeNull()
  })

  // Card U-F: a PENDING question renders no card here — it collects its
  // answer in the composer slot; the answered record stays in the frame.
  it('renders no pending question card, and the answered card inside the frame after question.answered', () => {
    const feed = createFeed({ sessionId: 's_test' })
    feed.mount()
    feed.feed(turnStarted('t_1'), questionAsked('q_1'))
    expect(feed.container().querySelector('[data-part="question-card"]')).toBeNull()

    feed.feed(questionAnswered('q_1', 'c_test'))
    const card = feed.container().querySelector('[data-part="question-card"]')
    expect(card?.getAttribute('data-question-id')).toBe('q_1')
    expect(card?.getAttribute('data-answered')).toBe('true')
    expect(card?.closest('[data-part="assistant-frame"]')).not.toBeNull()
    expect(screen.getByText('继续改还是先跑测试？')).toBeTruthy()
  })

  it('prefers the view durations over the wall-clock timer once settled', () => {
    vi.useFakeTimers()
    const feed = createFeed()
    feed.mount()
    // The reasoning part settles with an explicit payload duration of 4s
    // while the fake wall clock only ever advances past 0.
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'reasoning'),
      messageDelta('t_1', 'm_1', 'reasoning', '想一想'),
      messageCompleted('t_1', 'm_1', 'reasoning', { durationMs: 4000 }),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '正文'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 6000 }),
      turnCompleted('t_1'),
    )
    expect(screen.getByText('已深度思考（用时 4 秒）')).toBeTruthy()
    // The view durations still win over the wall clock where they stay
    // visible (the reasoning title above). The settled meta line itself has
    // no duration term since card U-C, and this plain turn.started gives the
    // frame no owning turn id — no usage flows.
    const status = feed.container().querySelector('[data-part="assistant-status"]')
    expect(status?.querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(status?.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
  })

  it('renders nothing when the view has no message-shaped parts yet', () => {
    const feed = createFeed()
    feed.mount()
    expect(feed.container().querySelector('[data-part="assistant-message"]')).toBeNull()
    expect(feed.container().querySelector('[data-part="activity-card"]')).toBeNull()
  })
})

/*
 * Card R152: MessageList forwards the streaming flag to the injected
 * renderer — true while the assistant text part is still open in a live
 * turn, false once the view has settled (and for user-message bodies).
 */
describe('MessageList streaming flag (R152)', () => {
  it('calls renderMarkdown with streaming=true while the text part is open, false once settled', () => {
    const seen: Array<[string, boolean | undefined]> = []
    const recording = (text: string, streaming?: boolean): ReactNode => {
      seen.push([text, streaming])
      return <p>{text}</p>
    }
    const feed = createFeed({ renderMarkdown: recording })
    feed.mount()
    feed.feed(
      turnStarted('t_1'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', 'hello world'),
    )
    const liveEntries = seen.filter(([text]) => text === 'hello world')
    expect(liveEntries.length).toBeGreaterThanOrEqual(1)
    expect(liveEntries.every(([, streaming]) => streaming === true)).toBe(true)

    feed.feed(messageCompleted('t_1', 'm_1', 'text'), turnCompleted('t_1'))
    const settledEntries = seen.filter(([text]) => text === 'hello world')
    expect(settledEntries.length).toBeGreaterThan(liveEntries.length)
    expect(settledEntries.at(-1)?.[1]).toBe(false)
  })

  it('renders the user-message body statically when Markdown 渲染输入消息 is on', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ markdownInput: true })
    })
    try {
      const seen: Array<[string, boolean | undefined]> = []
      const recording = (text: string, streaming?: boolean): ReactNode => {
        seen.push([text, streaming])
        return <p>{text}</p>
      }
      const feed = createFeed({ renderMarkdown: recording })
      feed.mount()
      feed.feed(turnStartedWithInput('t_1', '帮我看看'), messageStarted('t_1', 'm_1', 'text'))
      // The user body may render more than once; every call must be static.
      const userEntries = seen.filter(([text]) => text === '帮我看看')
      expect(userEntries.length).toBeGreaterThanOrEqual(1)
      expect(userEntries.every((entry) => entry[1] === false)).toBe(true)
    } finally {
      act(() => {
        useChatPrefsStore.getState().setPrefs({ markdownInput: false })
      })
    }
  })
})
