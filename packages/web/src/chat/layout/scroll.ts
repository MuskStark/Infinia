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
}

/**
 * The stick-to-bottom state of one scroll container: pinned starts true (a
 * freshly opened transcript opens at its latest message), every `sync`
 * re-reads whether the view is at the bottom — a user scrolling up releases
 * the pin, scrolling back re-arms it.
 */
export function createBottomFollower(): BottomFollower {
  let pinned = true
  return {
    follow: (element) => {
      if (pinned) scrollToBottom(element)
    },
    sync: (element) => {
      pinned = element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX
    },
  }
}
