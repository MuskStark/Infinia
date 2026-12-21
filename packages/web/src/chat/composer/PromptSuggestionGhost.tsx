/*
 * PromptSuggestionGhost (specs/web R161, card W-D; Cherry
 * ComposerPromptSuggestion.tsx — AGPL-3.0 read-only reference, values and
 * structure): the idle-session suggestion at the placeholder's position —
 * 13px secondary colour, one truncated line, pointer-events-none, and a
 * trailing non-truncating Tab kbd pill with the accept note. The shell
 * suppresses the textarea's placeholder while this is mounted, so it reads
 * as placeholder text.
 *
 * X-V real-render fix (2026-12-16): the overlay MEASURES the textarea
 * instead of assuming the field sits at the card's top. Anything mounted
 * above the field inside the composer card — the attachment chips (F2.11),
 * the R155 resize, the U-F blocked hint — pushes the textarea down, and a
 * fixed `top` padding left the ghost floating over those rows (measured
 * 35px off with one chip row). The anchor walks the textarea's offsetParent
 * chain to the positioning wrapper (offset offsets stay in layout units, so
 * the value stays exact under browser zoom and CSS zoom alike) and mirrors
 * the textarea's own padding and line-height, so the glyph grid matches the
 * placeholder's first line. A ResizeObserver on the card and the textarea
 * (plus window resize) re-measures when the field moves; no transition or
 * animation exists on the overlay, so reduced motion has nothing to suppress.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { Kbd } from '@infinia/v2-ui'

/** The composer field this overlay anchors to (Composer's textarea, R161). */
const FIELD_SELECTOR = '[data-slot="composer-input"]'

/** The measured anchor: the field's box within the positioning wrapper. */
interface FieldAnchor {
  top: number
  left: number
  paddingTop: number
  paddingLeft: number
  paddingRight: number
  paddingBottom: number
  lineHeight: number
}

const FALLBACK_ANCHOR: FieldAnchor = {
  top: 0,
  left: 0,
  paddingTop: 6,
  paddingLeft: 15,
  paddingRight: 15,
  paddingBottom: 0,
  lineHeight: 19.6,
}

/**
 * Sum of `offsetTop`/`offsetLeft` from `element` up to (excluding)
 * `ancestor` along the offsetParent chain. Offset offsets are layout units,
 * so the sum stays correct under zoom, where rect deltas would scale twice.
 * Returns null when the chain never reaches `ancestor` (detached tree).
 */
export function offsetWithin(element: HTMLElement, ancestor: HTMLElement): { top: number; left: number } | null {
  let top = 0
  let left = 0
  let node: HTMLElement | null = element
  for (let guard = 0; guard < 32 && node !== null; guard += 1) {
    if (node === ancestor) return { top, left }
    top += node.offsetTop
    left += node.offsetLeft
    node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null
  }
  return null
}

/** Reads the field's box and typography for the overlay's inline style. */
export function measureFieldAnchor(overlay: HTMLElement, field: HTMLElement): FieldAnchor {
  const wrapper = overlay.parentElement
  if (wrapper === null) return FALLBACK_ANCHOR
  const within = offsetWithin(field, wrapper)
  const style = window.getComputedStyle(field)
  const read = (value: string): number => Number.parseFloat(value) || 0
  return {
    top: within?.top ?? field.getBoundingClientRect().top - wrapper.getBoundingClientRect().top,
    left: within?.left ?? field.getBoundingClientRect().left - wrapper.getBoundingClientRect().left,
    paddingTop: read(style.paddingTop),
    paddingLeft: read(style.paddingLeft),
    paddingRight: read(style.paddingRight),
    paddingBottom: read(style.paddingBottom),
    lineHeight: read(style.lineHeight) || 19.6,
  }
}

export function PromptSuggestionGhost({ text, acceptLabel }: { text: string; acceptLabel: string }): ReactNode {
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const [anchor, setAnchor] = useState<FieldAnchor>(FALLBACK_ANCHOR)

  useLayoutEffect(() => {
    const overlay = overlayRef.current
    if (overlay === null) return
    const field = overlay.parentElement?.querySelector<HTMLElement>(FIELD_SELECTOR)
    if (field === null || field === undefined) return
    const remeasure = (): void => {
      setAnchor(measureFieldAnchor(overlay, field))
    }
    remeasure()
    // The field moves whenever the card's content above it changes (chips,
    // blocked hint) or the R155 handle resizes the field itself.
    const card = field.closest<HTMLElement>('[data-part="composer"]')
    const observers: ResizeObserver[] = []
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(remeasure)
      observer.observe(field)
      if (card !== null) observer.observe(card)
      observers.push(observer)
    }
    window.addEventListener('resize', remeasure)
    return () => {
      for (const observer of observers) observer.disconnect()
      window.removeEventListener('resize', remeasure)
    }
  }, [])

  return (
    <div
      ref={overlayRef}
      data-part="composer-suggestion"
      className="pointer-events-none absolute min-w-0 flex items-baseline gap-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]"
      style={{
        top: anchor.top,
        left: anchor.left,
        right: 0,
        paddingTop: anchor.paddingTop,
        paddingLeft: anchor.paddingLeft,
        paddingRight: anchor.paddingRight,
        paddingBottom: anchor.paddingBottom,
        // px REQUIRED: a bare number is a font-size multiplier in CSS, and
        // 19.6 × 13px blew the line box up 13-fold in the real render.
        lineHeight: `${anchor.lineHeight}px`,
      }}
    >
      <span className="min-w-0 truncate">{text}</span>
      <span className="flex shrink-0 items-center gap-2 text-[length:var(--fs-12)]">
        <Kbd className="bg-[color:var(--bg-muted)] text-[color:var(--text-3)]">Tab</Kbd>
        {acceptLabel}
      </span>
    </div>
  )
}
