/*
 * Ghost overlay acceptance (specs/web R161, card W-D; Cherry
 * ComposerPromptSuggestion.tsx values): pointer-events-none absolute overlay,
 * 13px secondary colour, single-line truncation with min-w-0, and the
 * trailing non-truncating Tab kbd pill + accept note.
 *
 * X-V real-render fix (2026-12-16): the overlay anchors to the MEASURED
 * textarea box instead of a fixed `14px 15px 0` padding — with attachment
 * chips above the field the fixed offset floated the ghost 35px over the
 * chips. These tests pin the offset-walk measurement (the chips case), the
 * padding/line-height mirroring, the re-measure on the ResizeObserver, and
 * the no-motion contract.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PromptSuggestionGhost, offsetWithin } from './PromptSuggestionGhost.js'

/**
 * React 18's createRoot clears the render container's pre-existing children,
 * so the composer DOM (card + field) must mount THROUGH React before the
 * ghost does — this harness builds the wrapper/card/field chain and only
 * then mounts the ghost (its measurement effect needs the field present).
 */
function ComposerHarness({
  onReady,
  text,
  acceptLabel,
}: {
  onReady: (wrapper: HTMLElement, card: HTMLElement, field: HTMLElement) => void
  text: string
  acceptLabel: string
}): ReactNode {
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const fieldRef = useRef<HTMLTextAreaElement | null>(null)
  const [ghostMounted, setGhostMounted] = useState(false)
  useLayoutEffect(() => {
    onReady(wrapperRef.current!, cardRef.current!, fieldRef.current!)
    setGhostMounted(true)
  }, [onReady])
  return (
    <div ref={wrapperRef}>
      <div ref={cardRef} data-part="composer">
        <textarea ref={fieldRef} data-slot="composer-input" />
      </div>
      {ghostMounted ? <PromptSuggestionGhost text={text} acceptLabel={acceptLabel} /> : null}
    </div>
  )
}

afterEach(cleanup)

/** jsdom layout stubs: an offsetParent chain + boxes for one field/card/wrapper. */
function stubLayout(): void {
  const wrappers = new Map<HTMLElement, { parent: HTMLElement | null; top: number; left: number }>()
  const define = (element: HTMLElement, parent: HTMLElement | null, top: number, left: number): void => {
    wrappers.set(element, { parent, top, left })
    Object.defineProperty(element, 'offsetTop', { configurable: true, get: () => wrappers.get(element)?.top ?? 0 })
    Object.defineProperty(element, 'offsetLeft', { configurable: true, get: () => wrappers.get(element)?.left ?? 0 })
    Object.defineProperty(element, 'offsetParent', { configurable: true, get: () => wrappers.get(element)?.parent ?? null })
  }
  ;(globalThis as Record<string, unknown>).__xvDefine = define
}

function defineBox(element: HTMLElement, parent: HTMLElement | null, top: number, left: number): void {
  const define = (globalThis as Record<string, unknown>).__xvDefine as (
    element: HTMLElement,
    parent: HTMLElement | null,
    top: number,
    left: number,
  ) => void
  define(element, parent, top, left)
}

/** Capturing ResizeObserver stub (jsdom has none). */
class CapturingResizeObserver {
  static instances: CapturingResizeObserver[] = []
  callback: ResizeObserverCallback
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    CapturingResizeObserver.instances.push(this)
  }
  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
}

beforeEach(() => {
  CapturingResizeObserver.instances = []
  vi.stubGlobal('ResizeObserver', CapturingResizeObserver as unknown as typeof ResizeObserver)
  stubLayout()
})

describe('PromptSuggestionGhost (R161)', () => {
  it('renders the suggestion with the Tab pill and the accept note', () => {
    const { container } = render(<PromptSuggestionGhost text="要不要顺手补一个回归测试？" acceptLabel="接受" />)
    const ghost = container.querySelector('[data-part="composer-suggestion"]')
    expect(ghost).not.toBeNull()
    expect(ghost?.className).toContain('pointer-events-none')
    expect(ghost?.className).toContain('absolute')
    expect(ghost?.className).toContain('min-w-0')
    // 13px secondary colour — the placeholder's own look (Cherry values).
    expect(ghost?.className).toContain('text-[length:var(--fs-13)]')
    expect(ghost?.className).toContain('text-[color:var(--text-3)]')
    expect(ghost?.textContent).toContain('要不要顺手补一个回归测试？')
    expect(ghost?.textContent).toContain('接受')
    // The kbd pill renders the key name.
    expect(ghost?.querySelector('kbd')?.textContent).toBe('Tab')
  })

  it('keeps the trailing pill out of the truncating span (Cherry structure)', () => {
    const { container } = render(
      <PromptSuggestionGhost
        text="很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长的建议"
        acceptLabel="接受"
      />,
    )
    const ghost = container.querySelector('[data-part="composer-suggestion"]')
    expect(ghost).not.toBeNull()
    // First child: the truncating text span; second: the shrink-0 pill row.
    const children = ghost?.children ?? []
    expect(children.length).toBe(2)
    expect(children[0]!.className).toContain('truncate')
    expect(children[0]!.className).toContain('min-w-0')
    expect(children[1]!.className).toContain('shrink-0')
    expect(children[1]!.className).not.toContain('truncate')
  })

  it('carries no motion: no transition or animation classes (reduced-motion contract)', () => {
    const { container } = render(<PromptSuggestionGhost text="建议" acceptLabel="接受" />)
    const ghost = container.querySelector('[data-part="composer-suggestion"]')
    expect(ghost?.className).not.toContain('transition')
    expect(ghost?.className).not.toContain('animate')
  })

  it('anchors to the measured textarea, mirroring its padding and line-height (chips push the field down)', () => {
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
      return {
        paddingTop: '6px', paddingLeft: '15px', paddingRight: '15px', paddingBottom: '0px',
        lineHeight: '19.6px',
      } as unknown as CSSStyleDeclaration
    })
    const { baseElement } = render(
      <ComposerHarness
        text="建议"
        acceptLabel="接受"
        onReady={(wrapper, card, field) => {
          // Layout: wrapper → card at (0, 0) → field at (0, 38): a 31px chip
          // row + the card's own padding pushed the field down.
          defineBox(wrapper, null, 0, 0)
          defineBox(card, wrapper, 0, 0)
          defineBox(field, card, 38, 0)
        }}
      />,
    )
    const ghost = baseElement.querySelector<HTMLElement>('[data-part="composer-suggestion"]')!
    const style = ghost.getAttribute('style') ?? ''
    // The ghost's box starts at the FIELD's border box (top 38), and its own
    // padding mirrors the field's — the text origin lands on the first line.
    expect(style).toContain('top: 38px')
    expect(style).toContain('left: 0px')
    // React serialises the mirrored paddings as the shorthand; the line-height
    // MUST carry px — a bare number is a font-size multiplier in CSS.
    expect(style).toContain('padding: 6px 15px 0px')
    expect(style).toContain('line-height: 19.6px')
  })

  it('re-anchors when the field moves (the observer remeasures)', () => {
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
      return {
        paddingTop: '6px', paddingLeft: '15px', paddingRight: '15px', paddingBottom: '0px',
        lineHeight: '19.6px',
      } as unknown as CSSStyleDeclaration
    })
    let fieldHandle: HTMLElement | null = null
    let cardHandle: HTMLElement | null = null
    const { baseElement } = render(
      <ComposerHarness
        text="建议"
        acceptLabel="接受"
        onReady={(_wrapper, card, field) => {
          cardHandle = card
          fieldHandle = field
          defineBox(_wrapper, null, 0, 0)
          defineBox(card, _wrapper, 0, 0)
          defineBox(field, card, 0, 0)
        }}
      />,
    )
    const ghost = baseElement.querySelector<HTMLElement>('[data-part="composer-suggestion"]')!
    expect(ghost.getAttribute('style')).toContain('top: 0px')
    // Chips mount above the field: its offset drops by 31px; the ResizeObserver
    // on the card fires and the ghost re-anchors.
    const observer = CapturingResizeObserver.instances.at(-1)
    expect(observer).toBeDefined()
    defineBox(fieldHandle!, cardHandle!, 31, 0)
    act(() => {
      observer?.callback([], observer as unknown as ResizeObserver)
    })
    expect(ghost.getAttribute('style')).toContain('top: 31px')
  })

  it('offsetWithin walks the offsetParent chain and reports the sum (zoom-safe layout units)', () => {
    const wrapper = document.createElement('div')
    const card = document.createElement('div')
    const field = document.createElement('textarea')
    wrapper.appendChild(card)
    card.appendChild(field)
    defineBox(wrapper, null, 0, 0)
    defineBox(card, wrapper, 0, 0)
    defineBox(field, card, 38, 1)
    expect(offsetWithin(field, wrapper)).toEqual({ top: 38, left: 1 })
    // A detached element never reaches the ancestor: null.
    const orphan = document.createElement('div')
    expect(offsetWithin(orphan, wrapper)).toBeNull()
  })
})
