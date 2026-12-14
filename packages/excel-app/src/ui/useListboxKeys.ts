import { useState, type KeyboardEvent } from 'react'

/** The listbox keyboard model (specs/excel R24): ArrowUp / ArrowDown wrap, Home / End jump,
 * Enter picks the active option, Escape closes. Handled keys are swallowed. The element that
 * holds the focus is either the listbox itself or a combobox whose aria-controls names it —
 * that is how the active option is scrolled into view after a move. */
export function useListboxKeys(options: {
  count: number
  onPick: (index: number) => void
  onClose: () => void
  onEnter?: (index: number) => void
}): {
  active: number
  setActive(index: number): void
  onKeyDown(event: KeyboardEvent<HTMLElement>): void
  activeId(prefix: string): string | undefined
} {
  const [active, setActive] = useState(-1)

  function move(next: number, event: KeyboardEvent<HTMLElement>): void {
    setActive(next)
    const target = event.currentTarget
    const list = target.getAttribute('role') === 'listbox' ? target.id : target.getAttribute('aria-controls')
    if (list !== null && list !== '') {
      document.getElementById(`${list}-${next}`)?.scrollIntoView?.({ block: 'nearest' })
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      options.onClose()
      return
    }
    const count = options.count
    if (count === 0) return
    const forward = (next: number): void => {
      event.preventDefault()
      event.stopPropagation()
      move(next, event)
    }
    if (event.key === 'ArrowDown') return forward(active >= count - 1 ? 0 : active + 1)
    if (event.key === 'ArrowUp') return forward(active <= 0 ? count - 1 : active - 1)
    if (event.key === 'Home') return forward(0)
    if (event.key === 'End') return forward(count - 1)
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      if (active >= 0) (options.onEnter ?? options.onPick)(active)
    }
  }

  return {
    active,
    setActive,
    onKeyDown,
    activeId: (prefix: string) => (active < 0 ? undefined : `${prefix}-${active}`),
  }
}
