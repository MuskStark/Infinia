/*
 * Commit-on-blur field drafts (card W4, ui-workflow R20): one typed field
 * must not create a history step per keystroke — each control keeps a local
 * draft and commits on blur or Enter. `CommittedInput` also exposes an
 * imperative `insertSnippet` so the 插入引用 menu can splice a template at
 * the caret and re-focus (R18) without committing early.
 */
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 py-1 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

/** What the 插入引用 menu needs from a committed field. */
export interface CommittedInputHandle {
  /** Replaces the current selection (or inserts at the caret) with `text`. */
  insertSnippet(text: string): void
  /** Puts keyboard focus back on the input after an insertion. */
  focus(): void
}

export interface CommittedInputProps {
  value: string
  /** Called on blur / Enter only when the draft differs from `value`. */
  onCommit(value: string): void
  'aria-label': string
  placeholder?: string
  /** Style hook for narrow table cells; defaults to the inspector control. */
  className?: string
  /** When true the control shows but does not edit (read-only name display). */
  readOnly?: boolean
}

/**
 * A text input that holds a draft and commits once (R20). The draft resyncs
 * whenever the outer value changes (undo, auto layout, node switch).
 */
export const CommittedInput = forwardRef<CommittedInputHandle, CommittedInputProps>(
  function CommittedInput({ value, onCommit, placeholder, className, readOnly, ...rest }, ref) {
    const [draft, setDraft] = useState(value)
    const committedRef = useRef(value)
    const inputRef = useRef<HTMLInputElement | null>(null)

    // Adjust state when the outer value moves (React's render-time resync
    // pattern): undo/redo, auto layout or a node switch replace the draft.
    if (value !== committedRef.current) {
      committedRef.current = value
      setDraft(value)
    }

    const commit = (): void => {
      if (draft !== committedRef.current) {
        committedRef.current = draft
        onCommit(draft)
      }
    }

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
      if (event.key === 'Enter') {
        event.preventDefault()
        commit()
        inputRef.current?.blur()
      }
    }

    useImperativeHandle(
      ref,
      (): CommittedInputHandle => ({
        insertSnippet(text: string): void {
          const input = inputRef.current
          if (input === null) return
          const start = input.selectionStart ?? draft.length
          const end = input.selectionEnd ?? draft.length
          const next = draft.slice(0, start) + text + draft.slice(end)
          // The menu insertion is itself the discrete change (R20): commit it
          // at once so it can never be lost to a later node switch.
          committedRef.current = next
          setDraft(next)
          onCommit(next)
          requestAnimationFrame(() => {
            input.focus()
            const caret = start + text.length
            input.setSelectionRange(caret, caret)
          })
        },
        focus(): void {
          inputRef.current?.focus()
        },
      }),
      [draft],
    )

    return (
      <input
        {...rest}
        ref={(node) => {
          inputRef.current = node
        }}
        value={draft}
        readOnly={readOnly === true}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value)
        }}
        onBlur={commit}
        onKeyDown={onKeyDown}
        className={className ?? CONTROL_CLASS}
      />
    )
  },
)

/**
 * Multi-line variant with the same commit contract (note text, description).
 * Enter inserts a newline; only blur commits — one step per edit session.
 */
export function CommittedTextarea({
  value,
  onCommit,
  'aria-label': ariaLabel,
  placeholder,
  rows = 3,
  className,
}: {
  value: string
  onCommit(value: string): void
  'aria-label': string
  placeholder?: string
  rows?: number
  className?: string
}): ReactNode {
  const [draft, setDraft] = useState(value)
  const committedRef = useRef(value)

  if (value !== committedRef.current) {
    committedRef.current = value
    setDraft(value)
  }

  const commit = (): void => {
    if (draft !== committedRef.current) {
      committedRef.current = draft
      onCommit(draft)
    }
  }

  return (
    <textarea
      data-testid="committed-textarea"
      aria-label={ariaLabel}
      value={draft}
      placeholder={placeholder}
      rows={rows}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={commit}
      className={className ?? `${CONTROL_CLASS} resize-y`}
    />
  )
}
