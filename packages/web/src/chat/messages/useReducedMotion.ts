// Tracks the user's prefers-reduced-motion setting (card F2.5: streaming
// motion effects must respect it). Components use the result to skip
// animation classes entirely rather than hiding them in CSS.
import { useEffect, useState } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

function readPrefersReducedMotion(): boolean {
  if (typeof window !== 'object' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(QUERY).matches
}

/** True while the OS asks for reduced motion; live-updates on change. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(readPrefersReducedMotion)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(QUERY)
    const onChange = (event: MediaQueryListEvent): void => {
      setReduced(event.matches)
    }
    media.addEventListener('change', onChange)
    return () => {
      media.removeEventListener('change', onChange)
    }
  }, [])
  return reduced
}
