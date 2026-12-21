/*
 * Commit-on-blur field drafts (card E3; approach of the panel forms): one
 * committed change is one history step — each control keeps a local draft
 * and commits on blur / Enter, resyncing when the outer value moves (undo,
 * node switch). Written for the builder's inspector, not shared with the
 * panel forms.
 */
import { useState, useRef, type KeyboardEvent, type ReactNode } from 'react'

export const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 py-1 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

export const LABEL_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

export const ERROR_CLASS = 'mt-0.5 text-[length:var(--fs-12)] text-[color:var(--danger)]'

/** Resyncs a draft when the committed value moves from outside. */
export function useDraft(value: string): [string, (next: string) => void, (next: string) => void] {
  const [draft, setDraft] = useState(value)
  const committedRef = useRef(value)
  if (value !== committedRef.current) {
    committedRef.current = value
    setDraft(value)
  }
  const commit = (next: string): void => {
    committedRef.current = next
    setDraft(next)
  }
  return [draft, setDraft, commit]
}

/** A text input holding a draft; commits once on blur / Enter when changed. */
export function CommittedInput({
  value,
  onCommit,
  'aria-label': ariaLabel,
  placeholder,
  className,
  invalid,
}: {
  value: string
  onCommit(next: string): void
  'aria-label': string
  placeholder?: string
  className?: string
  invalid?: boolean
}): ReactNode {
  const [draft, setDraft, setCommitted] = useDraft(value)
  const commit = (): void => {
    if (draft !== value) {
      setCommitted(draft)
      onCommit(draft)
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    }
  }
  return (
    <input
      data-testid="committed-input"
      aria-label={ariaLabel}
      value={draft}
      placeholder={placeholder}
      aria-invalid={invalid === true}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={commit}
      onKeyDown={onKeyDown}
      className={className ?? CONTROL_CLASS}
    />
  )
}

/** Multi-line variant: Enter inserts a newline, blur commits. */
export function CommittedTextarea({
  value,
  onCommit,
  'aria-label': ariaLabel,
  placeholder,
  rows = 3,
  monospace,
  className,
}: {
  value: string
  onCommit(next: string): void
  'aria-label': string
  placeholder?: string
  rows?: number
  monospace?: boolean
  className?: string
}): ReactNode {
  const [draft, setDraft, setCommitted] = useDraft(value)
  const commit = (): void => {
    if (draft !== value) {
      setCommitted(draft)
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
      className={
        (className ?? CONTROL_CLASS) +
        ' resize-y' +
        (monospace === true ? ' font-[family-name:var(--mono)]' : '')
      }
    />
  )
}
