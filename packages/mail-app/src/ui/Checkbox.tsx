import type { ReactNode } from 'react'
import { Check } from './Icons.js'

interface CheckboxProps {
  label: string
  checked: boolean
  onChange(checked: boolean): void
}

/** A checkbox as a button with role="checkbox" (the excel App's pattern). */
export function Checkbox({ label, checked, onChange }: CheckboxProps): ReactNode {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      className={`ml-cbx${checked ? ' is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="ml-cbx-box">{checked ? <Check /> : null}</span>
    </button>
  )
}
