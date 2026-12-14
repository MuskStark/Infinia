import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { placePopover } from './place.js'

interface PopoverContextValue {
  innerRef: RefObject<HTMLDivElement | null>
  bodyRef: RefObject<HTMLDivElement | null>
  layerRef: RefObject<HTMLDivElement | null>
  setFrameMinHeight(height: number | null): void
  trackOpen(open: boolean): void
}

const PopoverContext = createContext<PopoverContextValue | null>(null)

function usePopoverContext(): PopoverContextValue {
  const context = useContext(PopoverContext)
  if (context === null) throw new Error('Popover must be used inside PopoverFrame')
  return context
}

/** Root of the wizard: the popovers portal into `.xl-layer`, outside the inert content region. */
export function PopoverFrame({ steps, children }: { steps: ReactNode; children: ReactNode }): ReactNode {
  const innerRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const layerRef = useRef<HTMLDivElement | null>(null)
  const [minHeight, setMinHeight] = useState<number | null>(null)
  const [openCount, setOpenCount] = useState(0)

  const context: PopoverContextValue = {
    innerRef,
    bodyRef,
    layerRef,
    setFrameMinHeight: setMinHeight,
    trackOpen: (open: boolean) => setOpenCount(count => Math.max(0, count + (open ? 1 : -1))),
  }

  return (
    <PopoverContext.Provider value={context}>
      <main className="xl">
        <div className="xl-inner" ref={innerRef} style={minHeight === null ? undefined : { minHeight }}>
          <div ref={bodyRef} inert={openCount > 0}>
            {steps}
            {children}
          </div>
          <div className="xl-layer" ref={layerRef} />
        </div>
      </main>
    </PopoverContext.Provider>
  )
}

export interface PopoverProps {
  anchorRef: RefObject<HTMLElement | null>
  className: string
  label: string
  matchAnchorWidth?: boolean
  onClose: () => void
  children: ReactNode
}

/** A floating layer positioned by ui/place.ts; closes on an outside press. */
export function Popover({ anchorRef, className, label, matchAnchorWidth = false, onClose, children }: PopoverProps): ReactNode {
  const context = usePopoverContext()
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [minWidth, setMinWidth] = useState<number | null>(null)

  useEffect(() => {
    context.trackOpen(true)
    return () => {
      context.trackOpen(false)
      context.setFrameMinHeight(null)
    }
    // Runs once: the context exposes stable setState wrappers, so the captured closures stay valid.
  }, [])

  useEffect(() => {
    function onPointerDown(event: PointerEvent): void {
      const target = event.target
      if (!(target instanceof Node)) return
      const popover = popoverRef.current
      if (popover?.contains(target) === true) return
      if (anchorRef.current?.contains(target) === true) return
      onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [anchorRef, onClose])

  useLayoutEffect(() => {
    const popover = popoverRef.current
    if (popover === null) return
    if (popover.offsetWidth === 0 && popover.offsetHeight === 0) return // jsdom: nothing to place yet

    function place(): void {
      const popoverNow = popoverRef.current
      const anchor = anchorRef.current
      const inner = context.innerRef.current
      const body = context.bodyRef.current
      if (popoverNow === null || anchor === null || inner === null || body === null) return
      const innerRect = inner.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      const placement = placePopover(
        {
          left: anchorRect.left - innerRect.left,
          top: anchorRect.top - innerRect.top,
          width: anchorRect.width,
          height: anchorRect.height,
        },
        { left: 0, top: 0, width: popoverNow.offsetWidth, height: popoverNow.offsetHeight },
        { width: inner.offsetWidth, height: body.offsetHeight },
      )
      setPosition(prev =>
        prev !== null && prev.left === placement.left && prev.top === placement.top ? prev : { left: placement.left, top: placement.top },
      )
      context.setFrameMinHeight(placement.minHeight)
      if (matchAnchorWidth) {
        const width = anchor.getBoundingClientRect().width
        setMinWidth(prev => (prev === width ? prev : width))
      }
    }

    place()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => place()) : null
    if (observer !== null) observer.observe(popover)
    window.addEventListener('resize', place)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', place)
    }
  })

  const layer = context.layerRef.current
  if (layer === null) return null
  const style: CSSProperties = {}
  if (position !== null) {
    style.left = position.left
    style.top = position.top
  }
  if (minWidth !== null) style.minWidth = minWidth
  return createPortal(
    <div ref={popoverRef} className={`xl-popover ${className}`} role="group" aria-label={label} style={style}>
      {children}
    </div>,
    layer,
  )
}
