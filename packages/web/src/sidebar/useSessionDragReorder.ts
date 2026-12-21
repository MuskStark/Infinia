/*
 * The sidebar's pointer drag state machine (card W-F, specs/web R163 · E286;
 * Cherry `Topics.tsx` canDrag/canDrop and the ui sortable's activation
 * constraints — AGPL-3.0 read-only reference, the thresholds and structure
 * only). No dnd library: pointerdown on a row arms the gesture; the drag
 * ACTIVATES after the pointer moves ≥8px with the button held (mouse / pen),
 * touch activates on a 250ms hold within a 5px tolerance. A press on a
 * `[data-no-dnd]` child (the pin slot, the rename editor) never arms, and a
 * rename active anywhere disables drags list-wide (Cherry #18700).
 *
 * Scope: rows drag ONLY within their source list = same project group AND
 * same pinned state — the machinery computes candidates from the sessions
 * matrix, so a cross-boundary or cross-group drop has no insertion point by
 * construction (E286 ②③). The dragged row follows the pointer via its own
 * `translateY` (transition-none + `data-dragging`), the insertion point shows
 * as the house caret (a 2px `--accent` line on the candidate row edge the
 * pointer would insert at — non-candidates never react), and a click under
 * the threshold stays a click. An active drag never selects (the post-drag
 * click is suppressed once) and never opens the context menu; while a drag
 * is in progress or right after one the sidebar's preview group is gated
 * (see the controller's `suppressesPreview`), so the hover card cannot open.
 * On pointerup the insertion index (pointer Y vs the mounted candidate rows'
 * midpoints) becomes one PATCH through `sessionOrder.ts`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import { computeInsertionOrder } from './sessionOrder.js'

/** Cherry's mouse/pen activation distance (drag-drop-root.tsx). */
export const DRAG_ACTIVATION_PX = 8
/** Cherry's touch activation: a 250ms hold within a 5px tolerance. */
export const TOUCH_HOLD_MS = 250
export const TOUCH_TOLERANCE_PX = 5
/**
 * Just past Radix's 500ms hover-open delay: a preview card must not open
 * "right after a drag", so the sidebar's preview group stays gated for this
 * long after the gesture ends.
 */
export const PREVIEW_LATCH_MS = 600

/** What one row tells the drag machinery about itself. */
export interface DragRowScope {
  readonly sessionId: string
  /** The project group id (or the R112 unassigned group id). */
  readonly groupId: string
  readonly pinned: boolean
  /** The session's current sort key (undefined = never ordered). */
  readonly order: number | undefined
}

/** Where the insertion caret rides: a candidate row and which edge. */
export interface DragCaret {
  readonly sessionId: string
  readonly edge: 'above' | 'below'
}

export interface SessionDragController {
  /** The dragged session while a gesture is active; null otherwise. */
  readonly activeId: string | null
  /** The insertion caret the candidate rows render; null when no drop point. */
  readonly caret: DragCaret | null
  /** Row pointerdown: arms the gesture (excluded zones and gates checked here). */
  begin(event: ReactPointerEvent<HTMLDivElement>, scope: DragRowScope): void
  /** Keyboard equivalent: one place within the row's own group, persisted like a drop. */
  moveOne(sessionId: string, direction: -1 | 1): void
  /** A rename is active somewhere: drags are disabled list-wide (Cherry #18700). */
  setRenamingActive(active: boolean): void
  /** True while a drag is in progress or right after one (gates the preview group). */
  suppressesPreview(): boolean
}

/**
 * The context default is the disabled controller — a bare SessionRow (tests,
 * chrome without a sidebar) never drags, exactly like the preview group's
 * disabled default.
 */
const disabledController: SessionDragController = {
  activeId: null,
  caret: null,
  begin: (): void => {},
  moveOne: (): void => {},
  setRenamingActive: (): void => {},
  suppressesPreview: (): boolean => false,
}

export const SessionDragContext = createContext<SessionDragController>(disabledController)

/** The sidebar's drag controller, or the disabled default without a provider. */
export function useSessionDragController(): SessionDragController {
  return useContext(SessionDragContext)
}

export interface SessionDragReorderOptions {
  /** The sessions matrix in visual order (the scoped source lists come from it). */
  dragRows: readonly DragRowScope[]
  /** The element under which the row DOM resolves (the sidebar's scroll region). */
  rootRef: { readonly current: HTMLElement | null }
  /** The scroll container — a drop must land inside its box. */
  scrollerRef: { readonly current: HTMLElement | null }
  /** The reorder commit (the sessionOrder PATCH hook). */
  onDrop(sessionId: string, order: number): void
  /** Called when a drag activates (the sidebar closes an open preview card). */
  onActivate?(): void
  /** false = dragging is disabled (a search filter is active: a filtered list is not the real order). */
  enabled: boolean
}

interface GestureListeners {
  move: (event: PointerEvent) => void
  up: (event: PointerEvent) => void
  cancel: () => void
}

interface GestureState {
  scope: DragRowScope
  rowEl: HTMLDivElement
  startX: number
  startY: number
  pointerId: number
  pointerType: string
  active: boolean
  timer: number | null
  suppress: ((event: Event) => void) | null
  listeners: GestureListeners | null
}

interface Insertion {
  index: number
  caret: DragCaret | null
}

export function useSessionDragReorder(options: SessionDragReorderOptions): SessionDragController {
  const [activeId, setActiveId] = useState<string | null>(null)
  const [caret, setCaret] = useState<DragCaret | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options
  const activeRef = useRef<string | null>(null)
  const renamingRef = useRef(false)
  const latchRef = useRef(0)
  const lastCaretRef = useRef<DragCaret | null>(null)
  const gestureRef = useRef<GestureState | null>(null)

  const scopedCandidates = useCallback((scope: DragRowScope): DragRowScope[] => {
    return optionsRef.current.dragRows.filter(
      (row) =>
        row.groupId === scope.groupId && row.pinned === scope.pinned && row.sessionId !== scope.sessionId,
    )
  }, [])

  /**
   * The insertion point for a pointer Y: bracket the MOUNTED candidate rows'
   * midpoints (virtualised lists only mount the window). Rejected when the
   * pointer sits inside a non-candidate session row (the pinned boundary, a
   * other project group — E286 ②③) or outside the scroller's box.
   */
  const computeInsertion = useCallback(
    (pointerY: number, gesture: GestureState): Insertion | null => {
      const candidates = scopedCandidates(gesture.scope)
      if (candidates.length === 0) return null
      const root = optionsRef.current.rootRef.current
      if (root === null) return null
      const withRects: Array<{ row: DragRowScope; rect: DOMRect; index: number }> = []
      for (let index = 0; index < candidates.length; index += 1) {
        const row = candidates[index]
        if (row === undefined) continue
        const element = root.querySelector(
          `[data-part="session-row"][data-session-id="${CSS.escape(row.sessionId)}"]`,
        )
        if (element !== null) withRects.push({ row, rect: element.getBoundingClientRect(), index })
      }
      if (withRects.length === 0) return null
      for (const element of root.querySelectorAll('[data-part="session-row"]')) {
        if (element === gesture.rowEl) continue // the dragged row follows the pointer
        const id = element.getAttribute('data-session-id')
        if (id !== null && candidates.some((candidate) => candidate.sessionId === id)) continue
        const rect = element.getBoundingClientRect()
        if (pointerY >= rect.top && pointerY <= rect.bottom) return null
      }
      const scroller = optionsRef.current.scrollerRef.current
      if (scroller !== null) {
        const box = scroller.getBoundingClientRect()
        if (pointerY < box.top || pointerY > box.bottom) return null
      }
      let prev: (typeof withRects)[number] | undefined
      let next: (typeof withRects)[number] | undefined
      for (const entry of withRects) {
        const mid = entry.rect.top + entry.rect.height / 2
        if (mid <= pointerY) prev = entry
        else {
          next = entry
          break
        }
      }
      let index: number
      if (next !== undefined) index = next.index
      else if (prev !== undefined) index = prev.index + 1
      else index = withRects[0]?.index ?? 0
      const last = candidates.length - 1
      const caretRow = index <= last ? candidates[index] : candidates[last]
      if (caretRow === undefined) return { index, caret: null }
      return { index, caret: { sessionId: caretRow.sessionId, edge: index <= last ? 'above' : 'below' } }
    },
    [scopedCandidates],
  )

  const updateCaret = useCallback(
    (pointerY: number, gesture: GestureState): void => {
      const insertion = computeInsertion(pointerY, gesture)
      const next = insertion === null ? null : insertion.caret
      const previous = lastCaretRef.current
      if (previous?.sessionId === next?.sessionId && previous?.edge === next?.edge) return
      lastCaretRef.current = next
      setCaret(next)
    },
    [computeInsertion],
  )

  const endGesture = useCallback((): void => {
    const gesture = gestureRef.current
    if (gesture === null) return
    gestureRef.current = null
    const listeners = gesture.listeners
    if (listeners !== null) {
      window.removeEventListener('pointermove', listeners.move)
      window.removeEventListener('pointerup', listeners.up)
      window.removeEventListener('pointercancel', listeners.cancel)
    }
    if (gesture.timer !== null) window.clearTimeout(gesture.timer)
    gesture.rowEl.removeAttribute('data-dragging')
    gesture.rowEl.style.transform = ''
    gesture.rowEl.style.transition = ''
    if (gesture.suppress !== null) {
      const suppress = gesture.suppress
      const rowEl = gesture.rowEl
      // The click (if any) dispatches right after pointerup; remove after.
      window.setTimeout(() => {
        rowEl.removeEventListener('click', suppress, true)
        rowEl.removeEventListener('contextmenu', suppress, true)
      }, 0)
    }
    activeRef.current = null
    lastCaretRef.current = null
    latchRef.current = Date.now() + PREVIEW_LATCH_MS
    setActiveId(null)
    setCaret(null)
  }, [])

  const activate = useCallback(
    (gesture: GestureState): void => {
      gesture.active = true
      activeRef.current = gesture.scope.sessionId
      setActiveId(gesture.scope.sessionId)
      gesture.rowEl.setAttribute('data-dragging', 'true')
      gesture.rowEl.style.transition = 'none'
      const suppress = (event: Event): void => {
        event.preventDefault()
        event.stopPropagation()
      }
      gesture.suppress = suppress
      // An active drag never selects (the post-drag click is eaten once —
      // removed after the pointerup tick in endGesture) and never opens the
      // row's context menu.
      gesture.rowEl.addEventListener('click', suppress, true)
      gesture.rowEl.addEventListener('contextmenu', suppress, true)
      optionsRef.current.onActivate?.()
    },
    [],
  )

  const handleMove = useCallback(
    (event: PointerEvent): void => {
      const gesture = gestureRef.current
      if (gesture === null || event.pointerId !== gesture.pointerId) return
      const dx = event.clientX - gesture.startX
      const dy = event.clientY - gesture.startY
      if (!gesture.active) {
        if (gesture.pointerType === 'touch') {
          // Beyond the tolerance before the hold completes: a scroll, not a drag.
          if (Math.hypot(dx, dy) > TOUCH_TOLERANCE_PX) endGesture()
          return
        }
        if (Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) return
        activate(gesture)
      }
      // The dragged row follows the pointer vertically (its own translation).
      gesture.rowEl.style.transform = `translateY(${event.clientY - gesture.startY}px)`
      updateCaret(event.clientY, gesture)
    },
    [activate, endGesture, updateCaret],
  )

  const handleUp = useCallback(
    (event: PointerEvent): void => {
      const gesture = gestureRef.current
      if (gesture === null || event.pointerId !== gesture.pointerId) return
      if (gesture.active) {
        const insertion = computeInsertion(event.clientY, gesture)
        if (insertion !== null) {
          const candidates = scopedCandidates(gesture.scope).map((row) => ({
            id: row.sessionId,
            order: row.order,
          }))
          optionsRef.current.onDrop(gesture.scope.sessionId, computeInsertionOrder(candidates, insertion.index))
        }
      }
      endGesture()
    },
    [computeInsertion, endGesture, scopedCandidates],
  )

  const handleCancel = useCallback((): void => {
    endGesture()
  }, [endGesture])

  // An unmount mid-gesture ends it without a drop.
  useEffect(() => endGesture, [endGesture])

  const begin = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, scope: DragRowScope): void => {
      if (event.button !== 0) return
      if (renamingRef.current) return
      if (!optionsRef.current.enabled) return
      const target = event.target
      if (target instanceof Element && target.closest('[data-no-dnd]') !== null) return
      if (gestureRef.current !== null) endGesture()
      const rowEl = event.currentTarget
      const gesture: GestureState = {
        scope,
        rowEl,
        startX: event.clientX,
        startY: event.clientY,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        active: false,
        timer: null,
        suppress: null,
        listeners: { move: handleMove, up: handleUp, cancel: handleCancel },
      }
      gestureRef.current = gesture
      window.addEventListener('pointermove', handleMove)
      window.addEventListener('pointerup', handleUp)
      window.addEventListener('pointercancel', handleCancel)
      if (event.pointerType === 'touch') {
        gesture.timer = window.setTimeout(() => {
          if (gestureRef.current === gesture && !gesture.active) activate(gesture)
        }, TOUCH_HOLD_MS)
      }
    },
    [activate, endGesture, handleCancel, handleMove, handleUp],
  )

  const moveOne = useCallback((sessionId: string, direction: -1 | 1): void => {
    const current = optionsRef.current
    if (!current.enabled || renamingRef.current) return
    const self = current.dragRows.find((row) => row.sessionId === sessionId)
    if (self === undefined) return
    const scoped = current.dragRows.filter((row) => row.groupId === self.groupId && row.pinned === self.pinned)
    const index = scoped.findIndex((row) => row.sessionId === sessionId)
    const target = index + direction
    if (index === -1 || target < 0 || target >= scoped.length) return
    const candidates = scoped
      .filter((row) => row.sessionId !== sessionId)
      .map((row) => ({ id: row.sessionId, order: row.order }))
    current.onDrop(sessionId, computeInsertionOrder(candidates, target))
  }, [])

  const setRenamingActive = useCallback((active: boolean): void => {
    renamingRef.current = active
  }, [])

  const suppressesPreview = useCallback((): boolean => {
    return activeRef.current !== null || Date.now() < latchRef.current
  }, [])

  return useMemo<SessionDragController>(
    () => ({ activeId, caret, begin, moveOne, setRenamingActive, suppressesPreview }),
    [activeId, caret, begin, moveOne, setRenamingActive, suppressesPreview],
  )
}
