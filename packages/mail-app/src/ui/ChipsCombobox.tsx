import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { Close } from './Icons.js'
import { Popover } from './Popover.js'

export interface ChipSuggestion {
  value: string
  label: string
  hint?: string
}

interface ChipsComboboxProps {
  label: string
  values: string[]
  onChange(values: string[]): void
  /** Suggestions for the typed text; empty when the address book has nothing to offer. */
  suggest(query: string): ChipSuggestion[]
}

/** The multi-value combobox of compose (R33): typed addresses become chips, the address
 * book offers suggestions. Enter commits the highlighted suggestion or the typed text;
 * Backspace on the empty input removes the last chip. CJK IME composition is respected:
 * Enter never commits while composing. ARIA combobox pattern — the input owns the listbox
 * via aria-activedescendant. */
export function ChipsCombobox({ label, values, onChange, suggest }: ChipsComboboxProps): ReactNode {
  const [text, setText] = useState('')
  const [composing, setComposing] = useState(false)
  const [active, setActive] = useState(-1)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listId = useId()

  const suggestions = text.trim() === '' ? [] : suggest(text)

  function addValue(value: string): void {
    setText('')
    setActive(-1)
    // A committed fragment may hold several comma-separated addresses — each becomes a chip.
    const fragments = value
      .split(',')
      .map(fragment => fragment.trim())
      .filter(fragment => fragment !== '' && !values.some(item => item.toLowerCase() === fragment.toLowerCase()))
    const fresh = fragments.filter(fragment => !fragments.some((other, index) => index < fragments.indexOf(fragment) && other.toLowerCase() === fragment.toLowerCase()))
    if (fresh.length === 0) return
    onChange([...values, ...fresh])
    inputRef.current?.focus()
  }

  function removeValue(value: string): void {
    onChange(values.filter(item => item !== value))
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing || composing) return
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault()
      const picked = suggestions[active]
      if (picked !== undefined) addValue(picked.value)
      else addValue(text)
      return
    }
    if (event.key === 'ArrowDown' && suggestions.length > 0) {
      event.preventDefault()
      setActive(prev => (prev >= suggestions.length - 1 ? 0 : prev + 1))
      return
    }
    if (event.key === 'ArrowUp' && suggestions.length > 0) {
      event.preventDefault()
      setActive(prev => (prev <= 0 ? suggestions.length - 1 : prev - 1))
      return
    }
    if (event.key === 'Backspace' && text === '' && values.length > 0) {
      event.preventDefault()
      onChange(values.slice(0, -1))
    }
  }

  return (
    <span className="ml-chips" ref={anchorRef}>
      {values.map(value => (
        <span key={value} className="ml-chip">
          <span className="ml-grow">{value}</span>
          <button type="button" className="ml-chip-x" aria-label={`${label}: ${value}`} onClick={() => removeValue(value)}>
            <Close />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        className="ml-chips-input"
        aria-label={label}
        aria-expanded={suggestions.length > 0}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        value={text}
        onChange={event => {
          setText(event.target.value)
          setActive(0)
        }}
        onKeyDown={onKeyDown}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {suggestions.length > 0 && (
        <Popover anchorRef={anchorRef} className="ml-menu" label={label} matchAnchorWidth onClose={() => setActive(-1)}>
          <div role="listbox" id={listId} aria-label={label}>
            {suggestions.map((suggestion, index) => (
              <div
                key={suggestion.value}
                role="option"
                id={`${listId}-${index}`}
                aria-selected={index === active}
                className={`ml-opt${index === active ? ' is-hl' : ''}`}
                onMouseDown={event => event.preventDefault()}
                onClick={() => addValue(suggestion.value)}
              >
                {suggestion.label}
                {suggestion.hint === undefined ? null : <span className="ml-mut">{suggestion.hint}</span>}
              </div>
            ))}
          </div>
        </Popover>
      )}
    </span>
  )
}
