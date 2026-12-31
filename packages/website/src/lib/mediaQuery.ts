import { useSyncExternalStore } from 'react'

/*
 * A viewport media query as React state (specs/website R49): the hero canvas
 * is a different illustration per layout — the wide sheet at 1180px and up,
 * the framed window below — so exactly one of them is in the DOM and the
 * accessibility tree, instead of hiding the other with CSS.
 */

function subscribe(query: string, onChange: () => void): () => void {
  const media = window.matchMedia(query)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

/** `true` while the viewport matches `query`; re-renders when it flips. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => subscribe(query, onChange),
    () => window.matchMedia(query).matches,
  )
}
