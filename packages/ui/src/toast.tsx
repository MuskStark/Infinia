/*
 * Infinia toast host (card F1.4). The upstream @cherrystudio/ui toast is a
 * top-center stacked viewport with English-default labels and a 3s timeout;
 * the card requires bottom-right placement, at most 3 visible toasts with a
 * FIFO queue, a 6s default duration and caller-supplied text, so the host is
 * written for this project while the item presentation (popover surface,
 * status icon, close button) follows the upstream look through the theme
 * variable contract from theme.css / tokens.css.
 *
 * Rules carried over from primitives.tsx:
 *   - No user-facing text: the message, optional title and the close button's
 *     accessible name all arrive via props from the caller (i18n layer).
 *   - Colors come only from theme CSS variables.
 *
 * The optional imperative (non-hook) entry point from the card is deliberately
 * not provided: state lives inside the provider so it can be tested in
 * isolation; code without React context should mount a small bridge component
 * that calls useToast once.
 */
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'

export type ToastKind = 'success' | 'error' | 'info'

export interface ToastOptions {
  /** Optional bold heading rendered above the message. */
  title?: string
  /** Auto-dismiss delay in ms; 0 keeps the toast until manually closed. Default 6000. */
  duration?: number
}

export interface ToastHostLabels {
  /** Accessible name for the manual close button (e.g. "关闭"); i18n-owned. */
  close: string
}

export interface ToastApi {
  success(message: string, options?: ToastOptions): void
  error(message: string, options?: ToastOptions): void
  info(message: string, options?: ToastOptions): void
}

interface ToastEntry {
  id: number
  kind: ToastKind
  message: string
  title?: string
  duration: number
}

const ToastHostContext = createContext<ToastApi | null>(null)

const TOAST_API_ERROR = 'useToast must be used inside <ToastHost>: no toast provider is mounted above this component.'

/** Imperative toast API; throws a developer error without a host. */
export function useToast(): ToastApi {
  const api = useContext(ToastHostContext)
  if (!api) {
    throw new Error(TOAST_API_ERROR)
  }
  return api
}

const DEFAULT_DURATION_MS = 6000
const VISIBLE_TOASTS = 3

const KIND_ICON: Record<ToastKind, ReactNode> = {
  success: <CheckCircle2 className="size-4 shrink-0 text-[color:var(--success)]" />,
  error: <AlertCircle className="size-4 shrink-0 text-[color:var(--danger)]" />,
  info: <Info className="size-4 shrink-0 text-[color:var(--info)]" />
}

/**
 * One rendered toast. Owns its countdown: the effect schedules the expiry for
 * the remaining time and, while paused (pointer over the viewport) or hidden
 * from the visible slice, cleanup banks the elapsed time so nothing expires
 * behind the scenes. duration 0 never schedules.
 */
function ToastItem({
  closeLabel,
  entry,
  onDismiss,
  paused
}: {
  closeLabel: string
  entry: ToastEntry
  onDismiss: (id: number) => void
  paused: boolean
}) {
  const remainingRef = useRef(entry.duration)
  const startedAtRef = useRef(0)

  useEffect(() => {
    if (paused || entry.duration <= 0) return
    const delay = Math.max(0, remainingRef.current)
    startedAtRef.current = Date.now()
    const timer = setTimeout(() => onDismiss(entry.id), delay)
    return () => {
      clearTimeout(timer)
      remainingRef.current -= Date.now() - startedAtRef.current
    }
  }, [entry.duration, entry.id, onDismiss, paused])

  return (
    <div
      className="pointer-events-auto flex w-[min(360px,calc(100vw-2rem))] items-start gap-3 rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] px-4 py-3 shadow-[var(--shadow-md)]"
      data-kind={entry.kind}>
      {KIND_ICON[entry.kind]}
      <div className="min-w-0 flex-1">
        {entry.title && (
          <div className="text-[length:var(--fs-14)] font-medium leading-5 text-[color:var(--text)]">{entry.title}</div>
        )}
        <div className="text-[length:var(--fs-13)] leading-5 break-words text-[color:var(--text-2)]">
          {entry.message}
        </div>
      </div>
      <button
        aria-label={closeLabel}
        className="-mr-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]"
        onClick={() => onDismiss(entry.id)}
        title={closeLabel}
        type="button">
        <X className="size-3.5" />
      </button>
    </div>
  )
}

/**
 * Provider hosting the bottom-right toast viewport. All toasts live in one
 * FIFO list; the first three render, the rest stay queued and mount (starting
 * their countdown) only when a slot frees up. The viewport mounts permanently
 * so assistive tech sees the aria-live region before the first toast fires.
 */
export function ToastHost({ children, labels }: { children: ReactNode; labels: ToastHostLabels }) {
  const [entries, setEntries] = useState<ToastEntry[]>([])
  const [paused, setPaused] = useState(false)
  const nextIdRef = useRef(1)

  const dismiss = useCallback((id: number) => {
    setEntries((prev) => prev.filter((entry) => entry.id !== id))
  }, [])

  const push = useCallback((kind: ToastKind, message: string, options?: ToastOptions) => {
    const id = nextIdRef.current++
    const entry: ToastEntry = { id, kind, message, duration: options?.duration ?? DEFAULT_DURATION_MS }
    if (options?.title !== undefined) {
      entry.title = options.title
    }
    setEntries((prev) => [...prev, entry])
  }, [])

  const api = useMemo<ToastApi>(
    () => ({
      success: (message, options) => push('success', message, options),
      error: (message, options) => push('error', message, options),
      info: (message, options) => push('info', message, options)
    }),
    [push]
  )

  const visible = entries.slice(0, VISIBLE_TOASTS)

  return (
    <ToastHostContext value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-[10000] flex flex-col items-end gap-2"
        data-toast-viewport=""
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}>
        {visible.map((entry) => (
          <ToastItem closeLabel={labels.close} entry={entry} key={entry.id} onDismiss={dismiss} paused={paused} />
        ))}
      </div>
    </ToastHostContext>
  )
}
