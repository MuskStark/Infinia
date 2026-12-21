import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from './Icons.js'
import { Popover } from './Popover.js'
import { useListboxKeys } from './useListboxKeys.js'

export interface SelectOption {
  value: string
  label: string
  hint?: string
}

interface SelectProps {
  label: string
  value: string
  options: SelectOption[]
  onChange(value: string): void
  disabled?: boolean
}

/** The single-value dropdown (account, folder, heading, font size…), following the excel
 * App's listbox pattern: trigger button + popover listbox, full keyboard model. */
export function Select({ label, value, options, onChange, disabled = false }: SelectProps): ReactNode {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const listId = useId()

  function close(): void {
    setOpen(false)
    triggerRef.current?.focus()
  }

  function choose(selected: string): void {
    onChange(selected)
    close()
  }

  function chooseIndex(index: number): void {
    const option = options[index]
    if (option !== undefined) choose(option.value)
  }

  function openMenu(): void {
    keys.setActive(options.findIndex(option => option.value === value))
    setOpen(true)
  }

  const keys = useListboxKeys({ count: options.length, onPick: chooseIndex, onClose: close })

  useEffect(() => {
    if (open && listRef.current !== null) listRef.current.focus()
  }, [open])

  const selected = options.find(option => option.value === value)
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
        onClick={() => (open ? close() : openMenu())}
      >
        <span className="ml-grow">{selected?.label ?? ''}</span>
        <ChevronDown />
      </button>
      {open && (
        <Popover anchorRef={triggerRef} className="ml-menu" label={label} matchAnchorWidth onClose={close}>
          <div
            role="listbox"
            id={listId}
            tabIndex={-1}
            aria-activedescendant={keys.activeId(listId)}
            ref={listRef}
            onKeyDown={keys.onKeyDown}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value
              return (
                <div
                  key={option.value}
                  role="option"
                  id={`${listId}-${index}`}
                  aria-selected={isSelected}
                  className={`ml-opt${isSelected ? ' is-on' : ''}${index === keys.active ? ' is-hl' : ''}`}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => choose(option.value)}
                >
                  {option.label}
                  {option.hint === undefined ? null : <span className="ml-mut">{option.hint}</span>}
                  {isSelected ? <Check /> : null}
                </div>
              )
            })}
          </div>
        </Popover>
      )}
    </>
  )
}
