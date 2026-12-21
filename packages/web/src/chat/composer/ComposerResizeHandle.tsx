/*
 * The composer's top-edge height handle and the expand/collapse corner (card
 * V-A, specs/web R155 / audit 3.3; Cherry ComposerSurfaceRuntime.tsx
 * `data-composer-resize-handle` + `data-composer-expand-corner` and
 * useComposerEditorFrameSizing.ts — AGPL-3.0 read-only reference, values and
 * structure only). Pointer drag and the keyboard (↑/↓ in Cherry's 16px step,
 * Home/End to the bounds) resize the textarea between the two-line minimum
 * (ceil(lineHeight × 2 + 6), the U-D sizing) and floor(chat stage × 0.5)
 * (Cherry's AUTO_MAX_HEIGHT_RATIO, measured off [data-part="chat-stage"], the
 * whole chat column — V-V real-render fix: the composer's own column halves
 * to ~3 lines and leaves the handle no travel); a 2px --border-strong line shows on
 * hover, focus and while dragging. The height persists through the
 * chat.composerHeight pref (R151 store + client-group seam) — the custom
 * height replaces the 12-line auto-grow cap, null restores it. The corner's
 * button (16px maximize/minimize glyphs) reveals on zone hover/focus:
 * expand = jump to the max, restore = clear the custom height. The auto-grow
 * layout effect lives here too (Composer.tsx sits at the 500-line cap).
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import type { ReactNode } from 'react'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { Maximize2Icon, Minimize2Icon } from '../messages/icons.js'

/** Cherry's COMPOSER_EDITOR_RESIZE_KEYBOARD_STEP. */
const KEYBOARD_STEP_PX = 16
/** Cherry's AUTO_MAX_HEIGHT_RATIO: the cap is half the chat column. */
const MAX_HEIGHT_RATIO = 0.5
/** Cap fallback when no chat column is measurable (tests, detached trees). */
export const COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX = 400
/** Fallback when the measured line-height is not a usable number (jsdom). */
const LINE_HEIGHT_FALLBACK_PX = 22

const HANDLE_CLASS =
  'group/composer-resize-handle absolute inset-x-4 top-0 z-3 h-2 cursor-row-resize focus-visible:outline-none'

const HANDLE_LINE_CLASS =
  'absolute inset-x-0 top-0 h-0.5 rounded-full bg-[color:var(--border-strong)] opacity-0 transition-opacity ' +
  'group-hover/composer-resize-handle:opacity-100 group-focus/composer-resize-handle:opacity-100 ' +
  'group-data-[resizing=true]/composer-resize-handle:opacity-100'

const CORNER_ZONE_CLASS = 'group/expand-corner absolute right-0 top-0 z-4 size-8'

const CORNER_BUTTON_CLASS =
  'pointer-events-none absolute right-1 top-1 flex size-6 cursor-pointer items-center justify-center rounded-full ' +
  'border-0 bg-transparent p-0 text-[color:var(--text-2)] opacity-0 transition-opacity duration-200 ' +
  'hover:bg-[color:var(--accent-soft)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none motion-reduce:transition-none ' +
  'group-hover/expand-corner:pointer-events-auto group-hover/expand-corner:opacity-100 ' +
  'group-focus-within/expand-corner:pointer-events-auto group-focus-within/expand-corner:opacity-100'

export interface ComposerHandleProps {
  ref: RefObject<HTMLDivElement | null>
  'data-resizing': 'true' | undefined
  role: 'separator'
  'aria-orientation': 'horizontal'
  'aria-valuemin': number
  'aria-valuemax': number
  'aria-valuenow': number
  'aria-label': string
  tabIndex: 0
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}

export interface ComposerCornerProps {
  'aria-pressed': boolean
  'aria-label': string
  title: string
  onClick: () => void
}

export interface ComposerEditorSizing {
  /** The active custom height (px); null = the default two-line behaviour. */
  customHeight: number | null
  minHeight: number
  maxHeight: number
  handleProps: ComposerHandleProps
  cornerProps: ComposerCornerProps
  /** True while a custom height is active (the corner's pressed state). */
  expanded: boolean
}

export function useComposerEditorSizing(options: {
  textAreaRef: RefObject<HTMLTextAreaElement | null>
  /** The draft (the auto-grow effect re-measures on every edit). */
  value: string
  /** The visible line cap used when no custom height is set. */
  lineLimit: number
  /** The persisted custom height (px); null/undefined = the default. */
  height: number | null | undefined
  /** Commits a new custom height; null clears it back to the default. */
  onHeightChange: ((height: number | null) => void) | undefined
}): ComposerEditorSizing {
  const { t } = useTranslation()
  const { textAreaRef } = options
  const [minHeight, setMinHeight] = useState(() => Math.ceil(LINE_HEIGHT_FALLBACK_PX * 2 + 6))
  const [maxHeight, setMaxHeight] = useState(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)
  const [customHeight, setCustomHeight] = useState<number | null>(options.height ?? null)
  const [isDragging, setIsDragging] = useState(false)
  // Ref mirror of customHeight: the pointerup commit reads the live value
  // without waiting for a render.
  const heightRef = useRef<number | null>(options.height ?? null)
  const dragRef = useRef<{ startY: number; startHeight: number; moved: boolean } | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)

  // The committed height mirrors the pref prop (boot sync, restore); the
  // callback need not re-render the parent (bare-component tests).
  useLayoutEffect(() => {
    const next = options.height ?? null
    heightRef.current = next
    setCustomHeight(next)
  }, [options.height])

  // The two-line minimum off the measured line height; the 0.5 cap off the
  // CHAT STAGE ([data-part="chat-stage"], the whole chat column — Cherry's
  // composer stage, R155's "聊天列高的一半"). V-V real-render fix: measuring
  // the composer's own column collapsed the cap to ~3 lines (a 146px column
  // halves to 73px, barely over the two-line minimum), so the drag and the
  // expand corner had almost no travel. Re-measured on window resizes; an
  // unmeasurable stage falls back to the composer column, then to the
  // constant (jsdom, detached trees).
  useLayoutEffect(() => {
    const el = textAreaRef.current
    if (el !== null) {
      const lineHeight = Number.parseFloat(window.getComputedStyle(el).lineHeight)
      if (Number.isFinite(lineHeight) && lineHeight > 0) setMinHeight(Math.ceil(lineHeight * 2 + 6))
    }
    const measure = (): void => {
      const stage = hostRef.current?.closest('[data-part="chat-stage"]')
      const host =
        stage instanceof HTMLElement && stage.clientHeight > 0
          ? stage
          : hostRef.current?.closest('[data-part="chat-composer-column"]')
      if (host instanceof HTMLElement && host.clientHeight > 0) {
        setMaxHeight(Math.max(minHeight, Math.floor(host.clientHeight * MAX_HEIGHT_RATIO)))
      }
    }
    measure()
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
    }
  }, [minHeight, textAreaRef])

  const clamp = useCallback(
    (height: number): number => Math.min(maxHeight, Math.max(minHeight, Math.round(height))),
    [minHeight, maxHeight],
  )

  const setHeight = useCallback((height: number | null): void => {
    heightRef.current = height
    setCustomHeight(height)
  }, [])

  const commit = useCallback(
    (height: number | null): void => {
      setHeight(height)
      options.onHeightChange?.(height)
    },
    [options.onHeightChange, setHeight],
  )

  const currentHeight = useCallback((): number => {
    const measured = textAreaRef.current?.offsetHeight ?? 0
    if (measured > 0) return measured
    return heightRef.current ?? minHeight
  }, [minHeight, textAreaRef])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    let next: number | null = null
    if (event.key === 'ArrowUp') next = currentHeight() + KEYBOARD_STEP_PX
    else if (event.key === 'ArrowDown') next = currentHeight() - KEYBOARD_STEP_PX
    else if (event.key === 'Home') next = minHeight
    else if (event.key === 'End') next = maxHeight
    else return
    event.preventDefault()
    commit(clamp(next))
  }

  // Live drag: the height follows the pointer (up = taller, Cherry's
  // startClientY − clientY), pointerup commits it to the pref seam.
  useLayoutEffect(() => {
    if (!isDragging) return
    const onMove = (move: PointerEvent): void => {
      const drag = dragRef.current
      if (drag === null) return
      drag.moved = true
      setHeight(clamp(drag.startHeight + drag.startY - move.clientY))
    }
    const onUp = (): void => {
      const drag = dragRef.current
      dragRef.current = null
      setIsDragging(false)
      // A click without movement must not lock the default in as a custom
      // height — only a real drag persists.
      if (drag?.moved === true) options.onHeightChange?.(heightRef.current)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [clamp, isDragging, options.onHeightChange, setHeight])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    dragRef.current = { startY: event.clientY, startHeight: currentHeight(), moved: false }
    setIsDragging(true)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // jsdom and detached trees have no capture; the window listeners above
      // carry the drag either way.
    }
  }

  const toggleExpand = useCallback((): void => {
    commit(heightRef.current === null ? maxHeight : null)
  }, [commit, maxHeight])

  // Auto-grow + custom height (moved from Composer.tsx for the 500-line cap,
  // same math): the cap is the custom height clamped to the bounds, or the
  // per-line 12-line cap; a custom height pins the field open at it.
  useLayoutEffect(() => {
    const el = textAreaRef.current
    if (el === null) return
    const lineHeight = Number.parseFloat(window.getComputedStyle(el).lineHeight)
    const perLine = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : LINE_HEIGHT_FALLBACK_PX
    const cap =
      heightRef.current === null
        ? Math.round(perLine * options.lineLimit)
        : Math.min(heightRef.current, maxHeight)
    el.style.maxHeight = `${cap}px`
    el.style.minHeight = `${minHeight}px`
    if (heightRef.current === null) {
      el.style.height = 'auto'
      const measured = el.scrollHeight
      if (measured > 0) el.style.height = `${Math.min(measured, cap)}px`
    } else {
      el.style.height = `${cap}px`
    }
  }, [customHeight, isDragging, maxHeight, minHeight, options.lineLimit, options.value, textAreaRef])

  return {
    customHeight,
    minHeight,
    maxHeight,
    expanded: customHeight !== null,
    handleProps: {
      ref: hostRef,
      'data-resizing': isDragging ? ('true' as const) : undefined,
      role: 'separator',
      'aria-orientation': 'horizontal',
      'aria-valuemin': minHeight,
      'aria-valuemax': maxHeight,
      'aria-valuenow': customHeight ?? (textAreaRef.current?.offsetHeight || minHeight),
      'aria-label': t('app.chat.composer.resizeHeight'),
      tabIndex: 0,
      onKeyDown,
      onPointerDown,
    },
    cornerProps: {
      'aria-pressed': customHeight !== null,
      'aria-label':
        customHeight === null ? t('app.chat.composer.expand') : t('app.chat.composer.restore'),
      title: customHeight === null ? t('app.chat.composer.expand') : t('app.chat.composer.restore'),
      onClick: toggleExpand,
    },
  }
}

/** The handle strip and the expand corner, rendered inside the composer card. */
export function ComposerResizeHandle({ sizing }: { sizing: ComposerEditorSizing }): ReactNode {
  return (
    <>
      <div {...sizing.handleProps} data-part="composer-resize-handle" className={HANDLE_CLASS}>
        <span aria-hidden="true" className={HANDLE_LINE_CLASS} />
      </div>
      <div data-part="composer-expand-corner" className={CORNER_ZONE_CLASS}>
        <button type="button" data-part="composer-expand" {...sizing.cornerProps} className={CORNER_BUTTON_CLASS}>
          {sizing.expanded ? (
            <Minimize2Icon className="h-4 w-4" />
          ) : (
            <Maximize2Icon className="h-4 w-4" />
          )}
        </button>
      </div>
    </>
  )
}
