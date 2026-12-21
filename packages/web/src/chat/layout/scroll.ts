// Transcript scrolling seam (specs/web/SPEC.md R40): the message list keeps
// the transcript pinned to the bottom while history hydration (R24 replay)
// or live frames grow it, and stops following as soon as the user scrolls
// away from the bottom. Kept as free functions so tests can spy on the
// calls and stub the element geometry (jsdom has no layout, so scrollTop/
// scrollHeight would both be 0 there).
export function scrollToBottom(element: HTMLElement): void {
  element.scrollTop = element.scrollHeight
}

/** Distance from the bottom that still counts as pinned (R40 tolerance). */
const BOTTOM_SLACK_PX = 4

export interface BottomFollower {
  /**
   * Scroll the element to its bottom, unless the user has scrolled away
   * from the bottom (the pin was released).
   */
  follow(element: HTMLElement): void
  /** Re-evaluate the pin from the element's current scroll geometry. */
  sync(element: HTMLElement): void
  /**
   * Whether the pin is armed (card V-C, specs/web R156): the list reads it
   * to render the floating scroll-to-bottom button while the reader has
   * scrolled away from the bottom. `follow`/`sync` semantics unchanged.
   */
  pinned(): boolean
}

/**
 * The stick-to-bottom state of one scroll container: pinned starts true (a
 * freshly opened transcript opens at its latest message), every `sync`
 * re-reads whether the view is at the bottom — a user scrolling up releases
 * the pin, scrolling back re-arms it.
 *
 * X-V real-render fix (2026-12-16, NV pass): a scroll event whose
 * `scrollHeight` moved since the last sync is LAYOUT, not the user — above
 * R165's threshold the virtualizer's dynamic measurement re-sizes the rows
 * block right after a burst lands, the browser re-clamps `scrollTop`, and
 * the scroll event that announces the clamp can carry a STALE distance
 * (measured 12px — the list's own pb-3 — with h shrinking 14888→14786 nine
 * milliseconds after the follower had pinned to 14888). Reading that event
 * as "the user scrolled away" released the pin mid-stream and the
 * transcript stopped following (the R156 button popped up with zero user
 * input). `sync` therefore tracks the last-seen height: when the height
 * moved while the pin is armed, the event is re-pinned (like `follow`
 * would) and the pin is NEVER released on it — the user's own scroll
 * events (unchanged height) keep the exact R40 semantics.
 */
export function createBottomFollower(): BottomFollower {
  let pinned = true
  let lastHeight = -1
  return {
    follow: (element) => {
      if (pinned) scrollToBottom(element)
    },
    sync: (element) => {
      const heightMoved = lastHeight !== -1 && element.scrollHeight !== lastHeight
      lastHeight = element.scrollHeight
      if (heightMoved && pinned) {
        scrollToBottom(element)
        return
      }
      pinned = element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX
    },
    pinned: () => pinned,
  }
}
