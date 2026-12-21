import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from './Icons.js'
import { Popover } from './Popover.js'
import { useListboxKeys } from './useListboxKeys.js'

export interface MultiOption {
  value: string
  label: string
}

interface MultiSelectProps {
  label: string
  values: string[]
  options: MultiOption[]
  onChange(values: string[]): void
  disabled?: boolean
}

/** The multi-value checkbox listbox (contact tags, group tags, status filter): a trigger
 * button showing `a, b, +n` and a popover of toggleable options. */
export function MultiSelect({ label, values, options, onChange, disabled = false }: MultiSelectProps): ReactNode {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const listId = useId()

  function close(): void {
    setOpen(false)
    triggerRef.current?.focus()
  }

  function toggle(value: string): void {
    onChange(values.includes(value) ? values.filter(item => item !== value) : [...values, value])
  }

  function toggleIndex(index: number): void {
    const option = options[index]
    if (option !== undefined) toggle(option.value)
  }

  const keys = useListboxKeys({ count: options.length, onPick: toggleIndex, onClose: close })

  useEffect(() => {
    if (open && listRef.current !== null) listRef.current.focus()
  }, [open])

  function summary(): string {
    const chosen = options.filter(option => values.includes(option.value))
    const labels = chosen.slice(0, 2).map(option => option.label)
    if (chosen.length > 2) labels.push(`+${chosen.length - 2}`)
    return labels.join(', ')
  }

  const summaryText = summary()
  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="ml-select"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={label}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="ml-grow">{summaryText === '' ? label : summaryText}</span>
        <ChevronDown />
      </button>
      {open && (
        <Popover anchorRef={triggerRef} className="ml-menu" label={label} matchAnchorWidth onClose={close}>
          <div
            role="listbox"
            aria-multiselectable="true"
            id={listId}
            tabIndex={-1}
            aria-activedescendant={keys.activeId(listId)}
            ref={listRef}
            onKeyDown={keys.onKeyDown}
          >
            {options.map((option, index) => {
              const isSelected = values.includes(option.value)
              return (
                <div
                  key={option.value}
                  role="option"
                  id={`${listId}-${index}`}
                  aria-selected={isSelected}
                  className={`ml-opt${isSelected ? ' is-on' : ''}${index === keys.active ? ' is-hl' : ''}`}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => toggle(option.value)}
                >
                  <span className={`ml-cbx-mini${isSelected ? ' is-on' : ''}`}>{isSelected ? <Check /> : null}</span>
                  {option.label}
                </div>
              )
            })}
          </div>
        </Popover>
      )}
    </>
  )
}
