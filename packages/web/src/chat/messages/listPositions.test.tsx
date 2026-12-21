// Card W-C dispatcher item A (specs/web R151 ② × R165 · E288): the anchor
// rail above the virtualisation threshold. Today the rail's stops map to
// MOUNTED user rows (`querySelectorAll`), so a stop whose row sits outside
// the virtual window does nothing. Above the threshold the click must drive
// the virtualizer's `scrollToIndex` on the stop's timeline node (align
// center, the old scrollIntoView block:'center'), and the active-stop
// highlight must follow the scroller, derived from the virtualizer's range.
// The virtualizer is MOCKED here (jsdom has no layout) so the seam is
// asserted exactly: index + align; useRowVirtualizer's real pipeline runs in
// MessageVirtualRows.test.tsx.
import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { SessionView } from '@infinia/v2-client'
import { initialView, reduce, type Event } from '@infinia/v2-client'

import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { initI18n } from '../../i18n/index.js'
import {
  messageCompleted,
  messageDelta,
  messageStarted,
  renderMarkdown,
  turnCompleted,
  turnStartedWithInput,
} from './harness.js'
import { MessageList } from './MessageList.js'

vi.mock('@tanstack/react-virtual', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-virtual')>()
  return { ...actual, useVirtualizer: vi.fn() }
})

const scrollToIndex = vi.fn()
/** The mocked range head: the first virtual item index of the window. */
let windowStart = 0

/** A fake virtualizer whose window is whatever `windowStart` holds. The
 * react adapter's type is `Virtualizer<Element, Element>`; the fake carries
 * the surface the rail and the row matrix touch, including the offset-based
 * lookup the active-stop derivation uses. */
function fakeVirtualiser(): ReturnType<typeof useVirtualizer> {
  return {
    getTotalSize: () => 62 * 160,
    scrollOffset: windowStart * 160,
    getVirtualItemForOffset: () => ({ index: windowStart }),
    getVirtualItems: () => [
      { index: windowStart, key: `k${windowStart}`, start: windowStart * 160, end: (windowStart + 1) * 160, size: 160, lane: 0 },
    ],
    scrollToIndex,
  } as unknown as ReturnType<typeof useVirtualizer>
}

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  vi.mocked(useVirtualizer).mockReturnValue(fakeVirtualiser())
  windowStart = 0
  scrollToIndex.mockClear()
})

afterEach(() => {
  vi.mocked(useVirtualizer).mockReset()
  cleanup()
})

/** One settled turn: user message + assistant frame (two timeline nodes). */
function turns(count: number, first = 1): Event[] {
  const events: Event[] = []
  for (let i = first; i < first + count; i += 1) {
    const turnId = `t_${i}`
    events.push(
      turnStartedWithInput(turnId, `第${i}问`),
      messageStarted(turnId, `m_${i}`, 'text'),
      messageDelta(turnId, `m_${i}`, 'text', `第${i}答`),
      messageCompleted(turnId, `m_${i}`, 'text'),
      turnCompleted(turnId),
    )
  }
  return events
}

function fold(events: Event[]): SessionView {
  let view = initialView
  for (const event of events) view = reduce(view, event)
  return view
}

function mountTranscript(view: SessionView): RenderResult {
  return render(
    <div data-slot="messages">
      <MessageList view={view} renderMarkdown={renderMarkdown} />
    </div>,
  )
}

function rerenderTranscript(app: RenderResult, view: SessionView): void {
  act(() => {
    app.rerender(
      <div data-slot="messages">
        <MessageList view={view} renderMarkdown={renderMarkdown} />
      </div>,
    )
  })
}

/** The rail stops of a mounted transcript. */
function stopsOf(app: RenderResult): NodeListOf<Element> {
  return app.container.querySelectorAll('[data-part="message-anchor"]')
}

describe('anchor rail above the threshold (R151 ② × R165, card W-C item A)', () => {
  let app: RenderResult
  const view = fold(turns(31)) // 62 nodes > 60 → virtualised

  beforeEach(() => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ navigation: 'anchor' })
    })
    app = mountTranscript(view)
  })

  afterEach(() => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ navigation: 'none' })
    })
    cleanup()
  })

  it('clicking a far stop drives scrollToIndex with that node\'s index and align center', () => {
    // 31 turns fold to 62 nodes; user nodes sit at even indexes. Stop
    // ordinal 20 = turn 21's user message = node 40 — far outside the
    // first window and never mounted.
    const stops = stopsOf(app)
    expect(stops).toHaveLength(31)
    fireEvent.click(stops[20]!)
    expect(scrollToIndex).toHaveBeenCalledWith(40, { align: 'center' })
    expect(scrollToIndex).toHaveBeenCalledTimes(1)
  })

  it('clicking the last stop scrolls to its node', () => {
    const stops = stopsOf(app)
    fireEvent.click(stops[30]!)
    expect(scrollToIndex).toHaveBeenCalledWith(60, { align: 'center' })
  })

  it('the active stop follows the virtualizer range: node 0 first, the scrolled stop later', () => {
    const stops = stopsOf(app)
    // The first window opens on node 0 — turn 1's user message is the stop.
    expect(stops[0]!.getAttribute('data-active')).toBe('true')
    expect(stops[0]!.getAttribute('aria-current')).toBe('true')
    expect(stops[1]!.getAttribute('data-active')).toBeNull()
    // The virtualizer's range head moves past node 50 (turn 26's user
    // message, stop ordinal 25): the highlight follows the scroller.
    windowStart = 50
    rerenderTranscript(app, view)
    const after = stopsOf(app)
    expect(after[25]!.getAttribute('data-active')).toBe('true')
    expect(after[0]!.getAttribute('data-active')).toBeNull()
    expect(after[26]!.getAttribute('data-active')).toBeNull()
  })
})

describe('anchor rail below the threshold stays the DOM path (E288 short-list exception)', () => {
  it('a short list clicks through scrollIntoView and never touches the virtualizer', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ navigation: 'anchor' })
    })
    const scrollIntoView = vi.fn()
    const prototype = HTMLElement.prototype as unknown as { scrollIntoView?: unknown }
    const original = prototype.scrollIntoView
    prototype.scrollIntoView = scrollIntoView
    try {
      const app = mountTranscript(fold(turns(2))) // 4 nodes ≤ 60 → not virtualised
      const stops = stopsOf(app)
      expect(stops).toHaveLength(2)
      expect(stops[0]!.getAttribute('data-active')).toBeNull()
      fireEvent.click(stops[1]!)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollToIndex).not.toHaveBeenCalled()
    } finally {
      if (original !== undefined) prototype.scrollIntoView = original
      else delete prototype.scrollIntoView
      act(() => {
        useChatPrefsStore.getState().setPrefs({ navigation: 'none' })
      })
      cleanup()
    }
  })
})
