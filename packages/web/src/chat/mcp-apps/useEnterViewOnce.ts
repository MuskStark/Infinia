/*
 * Viewport gate (specs/mcp R24, E20, card R6.7 §2): while `active`, observes
 * the element with a 200px margin and fires `onEnter` exactly once when it
 * scrolls into view — a closed card makes no request before that.
 */
import { useEffect, type RefObject } from 'react'

export function useEnterViewOnce(
  active: boolean,
  ref: RefObject<HTMLElement | null>,
  onEnter: () => void,
): void {
  useEffect(() => {
    if (!active) return
    const el = ref.current
    if (el === null) return
    if (typeof IntersectionObserver !== 'function') {
      // No viewport knowledge available: open immediately rather than never.
      onEnter()
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          onEnter()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [active, ref, onEnter])
}
