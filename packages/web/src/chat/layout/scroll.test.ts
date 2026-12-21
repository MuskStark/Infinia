/*
 * createBottomFollower unit tests (specs/web R40; X-V real-render fix,
 * 2026-12-16 NV pass): the pin must NEVER release on a scroll event whose
 * scrollHeight moved since the last sync — above R165's threshold the
 * virtualizer's dynamic measurement re-sizes the rows block right after a
 * delta burst, the browser re-clamps scrollTop, and that event can carry a
 * stale distance (measured live: 12px with the height shrinking 14888 →
 * 14786 nine milliseconds after the follower had pinned). A user scroll
 * (height unchanged) keeps the exact R40 semantics: away releases, back
 * re-arms. Geometry is stubbed: jsdom has no layout.
 */
import { describe, expect, it } from 'vitest'

import { createBottomFollower, scrollToBottom } from './scroll.js'

/** An element whose geometry the test controls (jsdom has none). Returns the
 *  element plus a mutable `state` handle (scrollHeight is readonly on the
 *  DOM type, so tests grow/shrink it through `state.h`). */
function stubElement(geometry: { scrollHeight: number; scrollTop: number; clientHeight: number }): {
  element: HTMLElement
  state: { h: number; top: number; client: number }
} {
  const state = { h: geometry.scrollHeight, top: geometry.scrollTop, client: geometry.clientHeight }
  const element = {
    get scrollHeight() {
      return state.h
    },
    get clientHeight() {
      return state.client
    },
    get scrollTop() {
      return state.top
    },
    set scrollTop(value: number) {
      // The browser clamps to max scroll; scrollToBottom over-shoots on purpose.
      state.top = Math.min(value, state.h - state.client)
    },
  }
  return { element: element as unknown as HTMLElement, state }
}

describe('createBottomFollower (R40; the NV measured-resize fix)', () => {
  it('pins to the bottom on follow and reads pinned via sync', () => {
    const { element } = stubElement({ scrollHeight: 14704, scrollTop: 0, clientHeight: 873 })
    const follower = createBottomFollower()
    follower.follow(element)
    expect(element.scrollTop).toBe(14704 - 873)
    follower.sync(element)
    expect(follower.pinned()).toBe(true)
  })

  it('does NOT release the pin when a measurement SHRINKS the rows block (the NV race)', () => {
    const { element, state } = stubElement({ scrollHeight: 14704, scrollTop: 0, clientHeight: 873 })
    const follower = createBottomFollower()
    follower.follow(element)
    follower.sync(element) // lastHeight = 14704
    // The burst lands: the follower pins to the grown block (14888)…
    state.h = 14888
    follower.follow(element)
    expect(element.scrollTop).toBe(14888 - 873)
    follower.sync(element) // height moved → re-pin, still armed
    expect(follower.pinned()).toBe(true)
    // …then the virtualizer's measurement SHRINKS the block by 102px; the
    // re-clamped scroll event carried a stale 12px distance live. The pin
    // must hold and the follower must re-pin to the new bottom.
    state.h = 14786
    follower.sync(element)
    expect(follower.pinned()).toBe(true)
    expect(element.scrollTop).toBe(14786 - 873)
  })

  it('does NOT release the pin when measurement GROWS the block between events', () => {
    const { element, state } = stubElement({ scrollHeight: 5000, scrollTop: 4127, clientHeight: 873 })
    const follower = createBottomFollower()
    follower.follow(element)
    follower.sync(element)
    state.h = 5300 // a burst arrives, scroll event fires first
    follower.sync(element)
    expect(follower.pinned()).toBe(true)
    expect(element.scrollTop).toBe(5300 - 873)
  })

  it('releases the pin only on a user scroll (height unchanged) — R40 semantics', () => {
    const { element, state } = stubElement({ scrollHeight: 5000, scrollTop: 4127, clientHeight: 873 })
    const follower = createBottomFollower()
    follower.follow(element)
    follower.sync(element)
    expect(follower.pinned()).toBe(true)
    // The user scrolls up: height does not move, the distance exceeds the slack.
    element.scrollTop = 2000
    follower.sync(element)
    expect(follower.pinned()).toBe(false)
    // A measurement shift while DISARMED must not silently re-pin either.
    state.h = 5600
    follower.sync(element)
    expect(follower.pinned()).toBe(false)
    // Scrolling back to the bottom re-arms (unchanged height).
    element.scrollTop = 5600 - 873
    follower.sync(element)
    expect(follower.pinned()).toBe(true)
  })

  it('the first sync evaluates geometry without a height baseline', () => {
    const { element } = stubElement({ scrollHeight: 5000, scrollTop: 0, clientHeight: 873 })
    const follower = createBottomFollower()
    follower.sync(element)
    expect(follower.pinned()).toBe(false)
  })

  it('scrollToBottom over-shoots and the stub clamp lands on max scroll', () => {
    const { element } = stubElement({ scrollHeight: 900, scrollTop: 0, clientHeight: 300 })
    scrollToBottom(element)
    expect(element.scrollTop).toBe(600)
  })
})
