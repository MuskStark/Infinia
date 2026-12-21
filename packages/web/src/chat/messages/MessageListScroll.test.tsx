// E64 (specs/web/SPEC.md R40 〔2026-12-04 补〕): opening a session whose
// history hydrates through the replay (R24) keeps the transcript pinned to
// its latest message while the view grows, and stops following the moment
// the user scrolls away from the bottom (nothing yanks the reader back).
// The calls themselves are spied and the scroll geometry stubbed: jsdom has
// no layout, so the observable contract is WHEN `scrollToBottom` fires and
// on which element.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialView, reduce, type Event, type SessionView } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { scrollToBottom } from '../layout/scroll.js'
import { messageDelta, messageStarted, renderMarkdown, turnStartedWithInput } from './harness.js'
import { MessageList } from './MessageList.js'

vi.mock('../layout/scroll.js', () => {
  // Spy on scrollToBottom; the follower state machine is mirrored here
  // (the real one cannot be importActual'd — its internal scrollToBottom
  // binding would bypass the spy). Same 4px bottom tolerance as scroll.ts,
  // plus the `pinned()` getter card V-C exposed for the scroll button.
  const BOTTOM_SLACK_PX = 4
  const scrollToBottom = vi.fn()
  const createBottomFollower = () => {
    let pinned = true
    return {
      follow: (element: HTMLElement): void => {
        if (pinned) scrollToBottom(element)
      },
      sync: (element: HTMLElement): void => {
        pinned = element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX
      },
      pinned: () => pinned,
    }
  }
  return { scrollToBottom, createBottomFollower }
})
const scrollMock = vi.mocked(scrollToBottom)

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  scrollMock.mockClear()
})

afterEach(() => {
  cleanup()
})

/** A hydrating turn: input + one streaming text message (three frames). */
function historyFrames(): Event[] {
  return [
    turnStartedWithInput('t_1', '把登录页的暗色对比度修一下'),
    messageStarted('t_1', 'm_1', 'text'),
    messageDelta('t_1', 'm_1', 'text', '先看一下现状。'),
  ]
}

function renderInScroller(view: SessionView) {
  return render(
    <div data-slot="messages">
      <MessageList view={view} renderMarkdown={renderMarkdown} />
    </div>,
  )
}

function rerenderInScroller(app: ReturnType<typeof renderInScroller>, view: SessionView): void {
  act(() => {
    app.rerender(
      <div data-slot="messages">
        <MessageList view={view} renderMarkdown={renderMarkdown} />
      </div>,
    )
  })
}

describe('stick-to-bottom while history hydrates (specs/web R40)', () => {
  it('follows the hydration growth (empty view: no scroll), ending pinned at the latest message (E64)', () => {
    let view: SessionView = initialView
    const app = renderInScroller(view)
    // The session is open but the replay has not delivered anything yet.
    expect(scrollMock).not.toHaveBeenCalled()

    act(() => {
      for (const event of historyFrames()) {
        view = reduce(view, event)
      }
    })
    rerenderInScroller(app, view)
    // History arrived: the scroller was driven to the bottom.
    expect(scrollMock).toHaveBeenCalled()
    const scroller = app.container.querySelector('[data-slot="messages"]')
    expect(scrollMock.mock.calls[scrollMock.mock.calls.length - 1]?.[0]).toBe(scroller)

    // Live frames keep coming while the view stays pinned: still following.
    scrollMock.mockClear()
    act(() => {
      view = reduce(view, messageDelta('t_1', 'm_1', 'text', ' 继续读。'))
    })
    rerenderInScroller(app, view)
    expect(scrollMock).toHaveBeenCalledTimes(1)
    expect(scrollMock.mock.calls[0]?.[0]).toBe(scroller)
  })

  it('follows on mount when the view already holds the history (revisit without replay)', () => {
    let view: SessionView = initialView
    for (const event of historyFrames()) view = reduce(view, event)
    renderInScroller(view)
    expect(scrollMock).toHaveBeenCalledTimes(1)
    expect(scrollMock.mock.calls[0]?.[0]).not.toBeNull()
  })

  it('never scrolls while the timeline stays empty', () => {
    renderInScroller(initialView)
    expect(scrollMock).not.toHaveBeenCalled()
  })

  it('releases the pin when the user scrolls away; later frames do not yank the view (E64)', () => {
    let view: SessionView = initialView
    for (const event of historyFrames()) view = reduce(view, event)
    const app = renderInScroller(view)
    const scroller = app.container.querySelector('[data-slot="messages"]')
    if (scroller === null) throw new Error('scroll container missing')
    expect(scrollMock).toHaveBeenCalled()

    // The user scrolled up: geometry far from the bottom (jsdom has no
    // layout, so stub the geometry the sync reads).
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(scroller, 'scrollTop', { value: 1200, configurable: true })
    act(() => {
      scroller.dispatchEvent(new Event('scroll'))
    })
    scrollMock.mockClear()

    act(() => {
      view = reduce(view, messageDelta('t_1', 'm_1', 'text', ' 又长了一点。'))
    })
    rerenderInScroller(app, view)
    expect(scrollMock).not.toHaveBeenCalled()

    // Scrolling back to the bottom re-arms the follow.
    Object.defineProperty(scroller, 'scrollTop', { value: 1596, configurable: true })
    act(() => {
      scroller.dispatchEvent(new Event('scroll'))
    })
    scrollMock.mockClear()
    act(() => {
      view = reduce(view, messageDelta('t_1', 'm_1', 'text', ' 尾随一句。'))
    })
    rerenderInScroller(app, view)
    expect(scrollMock).toHaveBeenCalledTimes(1)
    expect(scrollMock.mock.calls[0]?.[0]).toBe(scroller)
  })
})

/*
 * Card V-C (specs/web R156 · E279, audit 1.15; Cherry MessageVirtualList
 * ScrollToBottomButton — measurements only): while R40's pin is disarmed
 * (beyond the 4px slack) and the timeline is non-empty, a centred floating
 * 「回到底部」 button appears at the bottom of the message column; clicking
 * drives the existing scrollToBottom seam and the follower's next `sync`
 * re-arms the pin, which hides the button again.
 */
describe('scroll-to-bottom button (specs/web R156 · E279, card V-C)', () => {
  /** The same hydrating turn as above, pre-folded. */
  function framedView(): SessionView {
    let view: SessionView = initialView
    for (const event of historyFrames()) view = reduce(view, event)
    return view
  }

  /** Stubs the scroller geometry jsdom lacks and fires one scroll event. */
  function scrollInScroller(scroller: Element, scrollTop: number): void {
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(scroller, 'scrollTop', { value: scrollTop, configurable: true })
    act(() => {
      scroller.dispatchEvent(new Event('scroll'))
    })
  }

  it('stays hidden while the follower is pinned and never renders on the empty state', () => {
    renderInScroller(framedView())
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
    cleanup()
    renderInScroller(initialView)
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
    expect(document.querySelector('[data-part="scroll-to-bottom-button-layer"]')).toBeNull()
  })

  it('appears centred at the bottom once a sync reads away from the bottom (E279 ①)', () => {
    const app = renderInScroller(framedView())
    const scroller = app.container.querySelector('[data-slot="messages"]')
    if (scroller === null) throw new Error('scroll container missing')
    scrollInScroller(scroller, 1200)
    const layer = document.querySelector<HTMLElement>('[data-part="scroll-to-bottom-button-layer"]')
    if (layer === null) throw new Error('scroll button layer missing')
    // Absolutely positioned against the message column's wrapper (Cherry's
    // `absolute inset-x-0 flex justify-center` layer), above the composer
    // area, at `max(24px, the list's bottom padding)` (Cherry
    // scrollToBottomButtonBottomOffset; our list bottom padding is pb-3).
    expect(layer.className).toContain('absolute')
    expect(layer.className).toContain('inset-x-0')
    expect(layer.className).toContain('justify-center')
    expect(layer.style.bottom).toBe('max(24px, 0.75rem)')
    const button = document.querySelector('[data-part="scroll-to-bottom-button"]')
    if (button === null) throw new Error('scroll button missing')
    // Cherry's 36px round outline button: ArrowDown glyph + translucent
    // blurred surface + the two-layer shadow carrier class.
    expect(button.className).toContain('h-9 w-9 rounded-full')
    expect(button.className).toContain('backdrop-blur-sm')
    expect(button.className).toContain('infinia-scroll-to-bottom')
    expect(button.getAttribute('aria-label')).toBe('回到底部')
    expect(button.querySelector('svg path')?.getAttribute('d')).toContain('M12 5')
  })

  it('clicking scrolls to the bottom and the next sync re-arms the pin and hides the button (E279 ③)', () => {
    const app = renderInScroller(framedView())
    const scroller = app.container.querySelector('[data-slot="messages"]')
    if (scroller === null) throw new Error('scroll container missing')
    scrollInScroller(scroller, 1200)
    const button = document.querySelector('[data-part="scroll-to-bottom-button"]')
    if (button === null) throw new Error('scroll button missing')
    scrollMock.mockClear()
    fireEvent.click(button)
    expect(scrollMock).toHaveBeenCalledTimes(1)
    expect(scrollMock.mock.calls[0]?.[0]).toBe(scroller)
    // The programmatic scroll fires a scroll event in the browser; the
    // follower's normal sync re-arms the pin and the button disappears.
    scrollInScroller(scroller, 1600)
    expect(document.querySelector('[data-part="scroll-to-bottom-button"]')).toBeNull()
  })
})
