// Card U9 / specs/web R98 through-MessageList wiring: a turn.failed fold
// marks its OWN frame — the error card (title, verbatim message, 详情 toggle)
// renders inside that frame after the content rows and before the footer,
// later frames stay clean, and the settled meta line of a failed turn omits
// the token segment (turn.failed carries no usage).
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { createFeed, messageCompleted, messageDelta, messageStarted, turnFailed, turnStartedWithInput, tsPlus, SID } from './harness.js'
import { resetForTests } from './dismissedErrors.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetForTests()
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

describe('the failed turn renders its error card (specs/web R98)', () => {
  it('renders the error card inside the failed frame only, after the content rows', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '跑一下构建'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
      messageCompleted('t_1', 'm_1', 'text', { durationMs: 1000 }),
      turnFailed('t_1', 'UPSTREAM_FAILED', 'upstream 502, retry later'),
    )
    const container = feed.container()
    const card = container.querySelector('[data-part="error-card"]')
    expect(card).not.toBeNull()
    // Inside the failed frame, after the content segment.
    expect(card?.closest('[data-part="assistant-frame"]')?.getAttribute('data-turn-id')).toBe('t_1')
    const segment = container.querySelector('[data-part="assistant-message"]')
    expect(card!.compareDocumentPosition(segment!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeFalsy()
    expect(screen.getByText('响应中断')).toBeTruthy()
    expect(document.querySelector('[data-part="error-summary"]')?.textContent).toBe('upstream 502, retry later')
    // The footer still renders; the failed turn carries no usage, so the
    // card-U-C meta line (tokens · tokens/s only) stays empty.
    const meta = container.querySelector('[data-part="assistant-meta"]')
    expect(meta?.getAttribute('data-state')).toBe('completed')
    expect(container.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-speed"]')).toBeNull()
    // Card U-C: the whole error card is the button that opens the details.
    expect(card?.getAttribute('aria-expanded')).toBe('false')

    // A following turn's frame carries no error card.
    feed.feed(
      turnStartedWithInput('t_2', '再试一次'),
      messageStarted('t_2', 'm_2', 'text'),
      messageDelta('t_2', 'm_2', 'text', '好的。'),
    )
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-part="error-card"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-part="error-card"]')[0]?.closest('[data-part="assistant-frame"]')?.getAttribute('data-turn-id')).toBe('t_1')
  })

  it('renders the empty failed frame — header + error card + footer with no content (the screenshot case)', () => {
    const feed = createFeed()
    feed.mount()
    // The model call dies before any part opens: the group has zero rows.
    feed.feed(turnStartedWithInput('t_1', '随便说点什么'), turnFailed('t_1', 'UPSTREAM_FAILED', 'mock upstream unavailable'))
    const container = feed.container()
    const frames = container.querySelectorAll('[data-part="assistant-frame"]')
    expect(frames).toHaveLength(1)
    const frame = frames[0]!
    expect(frame.getAttribute('data-turn-id')).toBe('t_1')
    // Exactly one header, the error card, and the footer — no content rows.
    expect(frame.querySelectorAll('[data-part="assistant-header"]')).toHaveLength(1)
    expect(frame.querySelectorAll('[data-part="error-card"]')).toHaveLength(1)
    expect(frame.querySelectorAll('[data-part="assistant-message"]')).toHaveLength(0)
    const footer = frame.querySelector('[data-part="assistant-status"]')
    expect(footer).not.toBeNull()
    expect(footer?.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(document.querySelector('[data-part="error-summary"]')?.textContent).toBe('mock upstream unavailable')
  })
})

describe('the error card dismisses per turn (specs/web R160, card W-C · E283)', () => {
  /** The card's compaction frame (ContextBoundaryRow.test's vocabulary). */
  function contextCompacted(at: string): Event {
    return {
      seq: 9001, ts: at, sessionId: 's_test', turnId: null, type: 'context.compacted',
      payload: { summary: 'earlier turns summarized', droppedMessages: 4 },
    }
  }

  it('dismissing hides only that turn\'s card; the frame, rows, footer, meta, regenerate and boundary stay', () => {
    const onRegenerate = vi.fn()
    const feed = createFeed({ sessionId: SID, onRegenerate })
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '第一问'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '第一答'),
      messageCompleted('t_1', 'm_1', 'text'),
      turnFailed('t_1', 'UPSTREAM_FAILED', 'first failure'),
      contextCompacted(tsPlus(50)),
      turnStartedWithInput('t_2', '第二问'),
      messageStarted('t_2', 'm_2', 'text'),
      messageDelta('t_2', 'm_2', 'text', '第二答'),
      messageCompleted('t_2', 'm_2', 'text'),
      turnFailed('t_2', 'UPSTREAM_FAILED', 'second failure'),
    )
    const container = feed.container()
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-part="error-card"]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-part="context-boundary"]')).toHaveLength(1)
    const frame2 = container.querySelectorAll('[data-part="assistant-frame"]')[1]!
    expect(frame2.getAttribute('data-turn-id')).toBe('t_2')
    expect(frame2.querySelectorAll('[data-part="assistant-message"]')).toHaveLength(1)
    expect(frame2.querySelector('[data-part="assistant-status"]')).not.toBeNull()
    expect(frame2.querySelector('[data-part="assistant-meta"]')).not.toBeNull()

    // Dismiss the LAST turn's error card.
    const dismiss = frame2.querySelector('[data-part="error-dismiss"]')
    if (dismiss === null) throw new Error('dismiss button missing')
    fireEvent.click(dismiss)

    // The card is gone; everything else of the frame stays.
    const cards = container.querySelectorAll('[data-part="error-card"]')
    expect(cards).toHaveLength(1)
    expect(cards[0]!.closest('[data-part="assistant-frame"]')?.getAttribute('data-turn-id')).toBe('t_1')
    expect(container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(2)
    const frame2after = container.querySelectorAll('[data-part="assistant-frame"]')[1]!
    expect(frame2after.querySelectorAll('[data-part="assistant-message"]')).toHaveLength(1)
    expect(frame2after.querySelector('[data-part="assistant-status"]')).not.toBeNull()
    expect(frame2after.querySelector('[data-part="assistant-meta"]')).not.toBeNull()
    // The regenerate entry of the last turn stays (idle session, R43).
    const regenerate = frame2after.querySelector('[data-part="message-action"][data-action="重新生成"]')
    expect(regenerate).not.toBeNull()
    expect(regenerate?.hasAttribute('disabled')).toBe(false)
    // The boundary row is untouched by the dismissal.
    expect(container.querySelectorAll('[data-part="context-boundary"]')).toHaveLength(1)

    // The turn's other appearances re-show the card until the page reloads:
    // only the in-memory set hides it — reset (the refresh story) brings it back.
    act(() => {
      resetForTests()
    })
    expect(container.querySelectorAll('[data-part="error-card"]')).toHaveLength(2)
  })
})
