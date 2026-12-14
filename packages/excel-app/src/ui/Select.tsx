import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from './Icons.js'
import { Popover } from './Popover.js'
import { useListboxKeys } from './useListboxKeys.js'

export interface SelectOption {
  value: string
  label: string
  hint?: string
  group?: string
}

interface SelectProps {
  label: string
  value: string | null
  noneLabel: string
  options: SelectOption[]
  onChange(value: string): void
  /** Visible text of the trigger; defaults to the selected option's label (specs/excel R31). */
  selectedLabel?: string
}

function buildItems(
  options: SelectOption[],
  value: string,
  active: number,
  listId: string,
  choose: (selected: string) => void,
): ReactNode[] {
  const items: ReactNode[] = []
  let previousGroup: string | undefined
  options.forEach((option, index) => {
    if (option.group !== previousGroup && index > 0) {
      items.push(<div key={`sep-${index}`} className="xl-sep" role="separator" />)
    }
    if (option.group !== undefined && option.group !== previousGroup) {
      items.push(<div key={`grp-${index}`} className="xl-grp">{option.group}</div>)
    }
    previousGroup = option.group
    const isSelected = option.value === value
    items.push(
      <div
        key={option.value}
        role="option"
        id={`${listId}-${index}`}
        aria-selected={isSelected}
        className={`xl-opt${isSelected ? ' is-on' : ''}${index === active ? ' is-hl' : ''}`}
        onMouseDown={event => event.preventDefault()}
        onClick={() => choose(option.value)}
      >
        {option.label}
        {option.hint === undefined ? null : <span className="xl-mut">{option.hint}</span>}
        {isSelected ? <Check /> : null}
      </div>,
    )
  })
  return items
}

/** The 拆分依据 dropdown of the sheet table (specs/excel R24, R31). */
export function Select({ label, value, noneLabel, options, onChange, selectedLabel }: SelectProps): ReactNode {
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

  if (value === null) {
    return <button type="button" className="xl-select is-none" disabled>{noneLabel}</button>
  }

  const selected = options.find(option => option.value === value)
  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="xl-select"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={label}
        onClick={() => (open ? close() : openMenu())}
      >
        <span className="xl-grow">{selectedLabel ?? selected?.label ?? ''}</span>
        <ChevronDown />
      </button>
      {open && (
        <Popover anchorRef={triggerRef} className="xl-menu" label={label} matchAnchorWidth onClose={close}>
          <div
            role="listbox"
            id={listId}
            tabIndex={-1}
            aria-activedescendant={keys.activeId(listId)}
            ref={listRef}
            onKeyDown={keys.onKeyDown}
          >
            {buildItems(options, value, keys.active, listId, choose)}
          </div>
        </Popover>
      )}
    </>
  )
}
