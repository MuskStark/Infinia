// Card W-B (specs/web/SPEC.md R165 · E288; Cherry MessageVirtualList.tsx —
// AGPL-3.0 read-only reference, the overscan = 6 parameter only): above the
// 60-node threshold the transcript mounts only the virtual window, while the
// short-list DOM (≤60 nodes) stays byte-for-byte the pre-virtualisation
// structure — every existing data-part query depends on it. jsdom has no
// layout, so the scroller's geometry is stubbed the way the R40 tests do
// (defineProperty on the scroll element) and every row reports the estimated
// height, making the virtual geometry deterministic: one turn folds to two
// timeline nodes (user + frame), each 160px, in a 400px viewport — so 31
// turns cover 62 nodes / 9920px of rows and the first window is ~10 rows.
import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialView, reduce, type Event, type SessionView } from '@infinia/v2-client'
import type { ReactNode } from 'react'

import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { initI18n } from '../../i18n/index.js'
import {
  messageCompleted,
  messageDelta,
  messageStarted,
  renderMarkdown,
  turnCompleted,
  turnStartedWithInput,
  tsPlus,
} from './harness.js'
import { MessageList } from './MessageList.js'

/** R165's transcript row estimate; the offsetHeight stub reports the same value. */
const ROW_HEIGHT = 160
/** The stubbed scroller viewport height. */
const CLIENT_HEIGHT = 400
/** The list root's own vertical padding (R127 ①: pt-1.5 + pb-3). */
const ROOT_PADS_PX = 18

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  // measureElement reads the border box; jsdom reports 0 — the stub pins every
  // row at the estimate, so the virtual geometry is deterministic.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => ROW_HEIGHT,
  })
})

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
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

/** A still-streaming turn's frames: the R152 caret stays on the last row. */
function liveTail(index: number): Event[] {
  const turnId = `t_${index}`
  return [
    turnStartedWithInput(turnId, `第${index}问`),
    messageStarted(turnId, `m_${index}`, 'text'),
    messageDelta(turnId, `m_${index}`, 'text', `第${index}答`),
  ]
}

/** The card's compaction frame (ContextBoundaryRow.test's vocabulary). */
function contextCompacted(at: string): Event {
  return {
    seq: 9001, ts: at, sessionId: 's_test', turnId: null, type: 'context.compacted',
    payload: { summary: 'earlier turns summarized', droppedMessages: 4 },
  }
}

function fold(events: Event[]): SessionView {
  let view = initialView
  for (const event of events) view = reduce(view, event)
  return view
}

interface ScrollerStub {
  element: HTMLElement
  /** Every direct `scrollTop` write (R40's follow seam writes this one). */
  scrollTopWrites: number[]
  setScrollTop(value: number): void
  setScrollHeight(value: number): void
}

/** An arbitrary viewport anchor for the stubbed rects (jsdom reports 0). */
const VIEWPORT_TOP = 1000

/** A DOMRect-shaped literal of the stubbed geometry (jsdom has no layout). */
function rectOf(top: number, height: number): DOMRect {
  return { top, bottom: top + height, height, width: 800, left: 0, right: 800, x: 0, y: top } as unknown as DOMRect
}

function stubScroller(element: HTMLElement, scrollHeight: number): ScrollerStub {
  const scrollTopWrites: number[] = []
  let scrollTop = 0
  Object.defineProperty(element, 'clientHeight', { value: CLIENT_HEIGHT, configurable: true })
  Object.defineProperty(element, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
      scrollTopWrites.push(value)
    },
  })
  // The virtualizer's scroll-margin recipe reads rects + scrollTop; jsdom
  // reports zero rects, so stub the pair the way the real layout behaves:
  // the scroller's box is fixed in the viewport, the list root scrolls with
  // the content (its rect top moves against the scroll position).
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rectOf(VIEWPORT_TOP, CLIENT_HEIGHT),
  })
  const root = element.querySelector('[data-part="message-list"]')
  if (root instanceof HTMLElement) {
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => rectOf(VIEWPORT_TOP - scrollTop, scrollHeightOf(element)),
    })
  }
  return {
    element,
    scrollTopWrites,
    setScrollTop: (value) => {
      scrollTop = value
    },
    setScrollHeight: (value) => {
      Object.defineProperty(element, 'scrollHeight', { value, configurable: true })
    },
  }
}

/** The scroller's CURRENT stubbed scrollHeight (the rect stubs read it). */
function scrollHeightOf(element: HTMLElement): number {
  return element.scrollHeight
}

/**
 * Mounts the transcript inside the chat page's scroll container
 * (`[data-slot="messages"]`, R40). The stub is installed in the ref callback
 * so the virtualizer's first layout-effect read already sees the geometry.
 */
function mountTranscript(
  view: SessionView,
  options: { scrollHeight?: number } = {},
): { app: RenderResult; scroller: ScrollerStub } {
  const holder: { stub: ScrollerStub | null } = { stub: null }
  const app = render(
    <div
      data-slot="messages"
      ref={(element) => {
        if (element !== null && holder.stub === null) {
          holder.stub = stubScroller(element, options.scrollHeight ?? 0)
        }
      }}
    >
      <MessageList view={view} renderMarkdown={renderMarkdown} />
    </div>,
  )
  if (holder.stub === null) throw new Error('scroll container missing')
  return { app, scroller: holder.stub }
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

describe('short list — the R165 threshold keeps the pre-change DOM (E288 second half)', () => {
  it('renders every node with no virtualizer wrapper, no marker, and the same rhythm classes', () => {
    const { app } = mountTranscript(fold(turns(10)))
    const root = app.container.querySelector('[data-part="message-list"]')
    expect(root?.getAttribute('data-virtualized')).toBeNull()
    expect(app.container.querySelector('[data-part="message-virtual-rows"]')).toBeNull()
    expect(app.container.querySelectorAll('[data-index]')).toHaveLength(0)
    // Every row of the ten-turn transcript is in the document.
    expect(app.container.querySelectorAll('[data-part="user-message"]')).toHaveLength(10)
    expect(app.container.querySelectorAll('[data-part="assistant-frame"]')).toHaveLength(10)
    // The pre-change rhythm: the transcript's first row is flush, the rest carry pt-2.5.
    const userRows = app.container.querySelectorAll('[data-part="user-message"]')
    expect(userRows[0]?.className).not.toContain('pt-2.5')
    expect(userRows[1]?.className).toContain('pt-2.5')
    const frames = app.container.querySelectorAll('[data-part="assistant-frame"]')
    expect(frames[0]?.className).toContain('pt-2.5')
  })

  it('virtualises only above the threshold: 60 nodes stay full, 61 nodes mount a window', () => {
    // 30 turns = 60 nodes; one compaction frame adds the 61st node.
    const at = mountTranscript(fold(turns(30)))
    expect(at.app.container.querySelector('[data-part="message-list"]')?.getAttribute('data-virtualized')).toBeNull()
    expect(at.app.container.querySelectorAll('[data-part="user-message"]')).toHaveLength(30)
    cleanup()
    const over = mountTranscript(fold([...turns(30), contextCompacted(tsPlus(999))]))
    expect(over.app.container.querySelector('[data-part="message-list"]')?.getAttribute('data-virtualized')).toBe('true')
    expect(over.app.container.querySelectorAll('[data-index]').length).toBeLessThan(61)
  })
})

describe('long list — the mounted window (E288 first half)', () => {
  it('mounts only the window: far rows absent, every mounted row carries its part hook', () => {
    const { app } = mountTranscript(fold(turns(31)))
    const root = app.container.querySelector('[data-part="message-list"]')
    expect(root?.getAttribute('data-virtualized')).toBe('true')
    const block = app.container.querySelector('[data-part="message-virtual-rows"]')
    expect(block).not.toBeNull()
    // The sized block of the dynamic-measurement recipe: 62 rows × 160px.
    expect(block?.getAttribute('style')).toContain('9920px')
    const mounted = app.container.querySelectorAll('[data-index]')
    expect(mounted.length).toBeGreaterThan(0)
    // The window is the viewport (3 rows) + overscan 6 on both sides + slack.
    expect(mounted.length).toBeLessThanOrEqual(3 + 2 * 6 + 3)
    // Every mounted wrapper carries exactly one row part hook, indexes unique.
    const indexes = Array.from(mounted).map((wrapper) => wrapper.getAttribute('data-index'))
    expect(new Set(indexes).size).toBe(indexes.length)
    for (const wrapper of Array.from(mounted)) {
      expect(
        wrapper.querySelector(
          '[data-part="user-message"], [data-part="assistant-frame"], [data-part="context-boundary"]',
        ),
      ).not.toBeNull()
    }
    // The head of the transcript is mounted; the far end is not.
    expect(app.queryByText('第1问')).not.toBeNull()
    expect(app.queryByText('第31问')).toBeNull()
    expect(app.queryByText('第31答')).toBeNull()
  })

  it('swaps the mounted window when the scroller scrolls; far rows unmount', () => {
    const { app, scroller } = mountTranscript(fold(turns(31)))
    expect(app.queryByText('第31问')).toBeNull()
    act(() => {
      // 9600px = row index 60 = turn 31's user message.
      scroller.setScrollTop(60 * ROW_HEIGHT)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    expect(app.queryByText('第31问')).not.toBeNull()
    expect(app.queryByText('第31答')).not.toBeNull()
    expect(app.queryByText('第1问')).toBeNull()
  })

  it('mounts the context-boundary row only when its window includes it (R159)', () => {
    // 15 turns, the compaction, 16 more turns: 61 nodes, boundary at index 30.
    const view = fold([...turns(15), contextCompacted(tsPlus(50)), ...turns(16, 16)])
    const { app, scroller } = mountTranscript(view)
    expect(app.container.querySelector('[data-part="context-boundary"]')).toBeNull()
    act(() => {
      scroller.setScrollTop(30 * ROW_HEIGHT)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    expect(app.container.querySelector('[data-part="context-boundary"]')).not.toBeNull()
  })
})

describe('R40 + R156 above the threshold', () => {
  it('opens pinned: the R40 follow drives the scroller to its bottom on mount', () => {
    const scrollHeight = 31 * 2 * ROW_HEIGHT + ROOT_PADS_PX
    const { app, scroller } = mountTranscript(fold(turns(31)), { scrollHeight })
    // The list opened at its latest message: the follower wrote scrollTop.
    expect(scroller.scrollTopWrites.at(-1)).toBe(scrollHeight)
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
    // Landing there keeps the pin armed (the follower's 4px slack).
    act(() => {
      scroller.setScrollTop(scrollHeight - CLIENT_HEIGHT)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
    void app
  })

  it('a user scroll-away mounts the button and its click drives the last row (R156)', () => {
    const scrollHeight = 31 * 2 * ROW_HEIGHT + ROOT_PADS_PX
    const { app, scroller } = mountTranscript(fold(turns(31)), { scrollHeight })
    act(() => {
      scroller.setScrollTop(1200)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    const button = document.querySelector('[data-part="scroll-to-bottom-button"]')
    if (button === null) throw new Error('scroll-to-bottom button missing')
    // The click must reach the scroller through the virtualizer's seam.
    const scrollTo = vi.fn((options: { top: number; behavior: string }): void => {})
    Object.defineProperty(scroller.element, 'scrollTo', { configurable: true, value: scrollTo })
    fireEvent.click(button)
    expect(scrollTo).toHaveBeenCalled()
    expect(scrollTo.mock.calls[0]?.[0]?.top).toBeGreaterThan(0)
    // Scrolling back near the bottom re-arms the pin; the button disappears.
    act(() => {
      scroller.setScrollTop(scrollHeight - CLIENT_HEIGHT)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
    void app
  })

  it('keeps R40 pinned while the view grows: appended frames keep driving the scroller (E288)', () => {
    const scrollHeight = 31 * 2 * ROW_HEIGHT + ROOT_PADS_PX
    const { app, scroller } = mountTranscript(fold(turns(31)), { scrollHeight })
    const atBottom = scrollHeight - CLIENT_HEIGHT
    act(() => {
      scroller.setScrollTop(atBottom)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    scroller.scrollTopWrites.length = 0
    // A live turn appends two nodes (33rd/34th… here the 32nd turn) while pinned.
    rerenderTranscript(app, fold([...turns(31), ...liveTail(32)]))
    // R40 still owns the growth: the follower drove the scroller to its bottom.
    expect(scroller.scrollTopWrites.at(-1)).toBe(scrollHeight)
    // The browser grows scrollHeight; the scroll event lands the window on the
    // appended rows and the follower's sync reads at-bottom (pin stays armed).
    const grown = 32 * 2 * ROW_HEIGHT + ROOT_PADS_PX
    act(() => {
      scroller.setScrollHeight(grown)
      scroller.setScrollTop(grown - CLIENT_HEIGHT)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    expect(app.queryByText('第32答')).not.toBeNull()
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
  })

  it('keeps the per-row streaming affordances on the mounted tail (R152)', () => {
    const scrollHeight = 31 * 2 * ROW_HEIGHT + ROOT_PADS_PX
    const { app, scroller } = mountTranscript(fold(turns(31)), { scrollHeight })
    rerenderTranscript(app, fold([...turns(31), ...liveTail(32)]))
    act(() => {
      const grown = 32 * 2 * ROW_HEIGHT + ROOT_PADS_PX
      scroller.setScrollHeight(grown)
      scroller.setScrollTop(grown - CLIENT_HEIGHT)
      scroller.element.dispatchEvent(new Event('scroll'))
    })
    const segments = app.container.querySelectorAll('[data-part="assistant-message"]')
    expect(segments.length).toBeGreaterThan(1)
    // The settled head carries no entrance; the streaming tail does (card V-C).
    expect(segments[0]?.className).not.toContain('infinia-block-appear')
    expect(segments[segments.length - 1]?.className).toContain('infinia-block-appear')
    expect(app.container.querySelector('[data-part="stream-cursor"]')).not.toBeNull()
  })
})

describe('anchor rail above the threshold (R151 ②)', () => {
  it('renders one stop per user message and its query still finds the mounted rows', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ navigation: 'anchor' })
    })
    try {
      const { app } = mountTranscript(fold(turns(31)))
      const rail = app.container.querySelector('[data-part="message-anchor-rail"]')
      expect(rail).not.toBeNull()
      const anchors = app.container.querySelectorAll('[data-part="message-anchor"]')
      expect(anchors.length).toBe(31)
      const mountedUsers = app.container.querySelectorAll('[data-part="user-message"]')
      // Virtualised: fewer rows are mounted than there are stops, but the rows
      // the rail scrolls to are still found by its query under the list root.
      expect(mountedUsers.length).toBeGreaterThan(0)
      expect(mountedUsers.length).toBeLessThanOrEqual(anchors.length)
      const firstStop = anchors[0]
      if (firstStop instanceof HTMLElement) {
        expect(() => {
          fireEvent.click(firstStop)
        }).not.toThrow()
      }
    } finally {
      act(() => {
        useChatPrefsStore.getState().setPrefs({ navigation: 'none' })
      })
    }
  })

  it('clicking a far stop drives the scroller to that user message (card W-C item A)', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ navigation: 'anchor' })
    })
    try {
      // A real scrollHeight (the R156 test's value): the virtualizer clamps
      // its target offset to the element's scrollable span, so the stub
      // needs the full content height for a mid-list stop to move.
      const { app, scroller } = mountTranscript(fold(turns(31)), { scrollHeight: 31 * 2 * ROW_HEIGHT + ROOT_PADS_PX })
      const anchors = app.container.querySelectorAll('[data-part="message-anchor"]')
      expect(anchors.length).toBe(31)
      // Stop ordinal 20 = turn 21's user message = node 40, never mounted in
      // the first window — the click must reach the scroller through the
      // virtualizer's scrollToIndex seam.
      const scrollTo = vi.fn((options: { top: number; behavior: string }): void => {})
      Object.defineProperty(scroller.element, 'scrollTo', { configurable: true, value: scrollTo })
      fireEvent.click(anchors[20]!)
      expect(scrollTo).toHaveBeenCalledTimes(1)
      expect(scrollTo.mock.calls[0]?.[0]?.top).toBeGreaterThan(0)
    } finally {
      act(() => {
        useChatPrefsStore.getState().setPrefs({ navigation: 'none' })
      })
    }
  })

  it('the active stop follows a real scroller scroll (card W-C item A)', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ navigation: 'anchor' })
    })
    try {
      const { app, scroller } = mountTranscript(fold(turns(31)))
      const active = (): Element | null => app.container.querySelector('[data-part="message-anchor"][data-active="true"]')
      // The window opens on node 0: the first stop is the active one.
      expect(app.container.querySelectorAll('[data-part="message-anchor"]')[0]?.getAttribute('data-active')).toBe('true')
      act(() => {
        // 60.5 rows: the node AT the scroller's offset is node 60 (turn 31's
        // user message — measurements carry the 6px scroll margin), so the
        // last stop owns the highlight.
        scroller.setScrollTop(60 * ROW_HEIGHT + ROW_HEIGHT / 2)
        scroller.element.dispatchEvent(new Event('scroll'))
      })
      const activeStop = active()
      if (activeStop === null) throw new Error('no active anchor stop after scroll')
      const anchors = app.container.querySelectorAll('[data-part="message-anchor"]')
      expect(activeStop).toBe(anchors[30])
      expect(activeStop.getAttribute('aria-label')).toBe('第31问')
      expect(anchors[0]?.getAttribute('data-active')).toBeNull()
    } finally {
      act(() => {
        useChatPrefsStore.getState().setPrefs({ navigation: 'none' })
      })
    }
  })
})
