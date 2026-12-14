import type { ReactNode } from 'react'
import { Check, Minus } from './Icons.js'

interface CheckboxProps {
  label: string
  checked: boolean
  mixed?: boolean
  onChange(checked: boolean): void
}

/** The tri-state checkbox of the sheet table: a button with role="checkbox" (specs/excel R24, R31). */
export function Checkbox({ label, checked, mixed = false, onChange }: CheckboxProps): ReactNode {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={mixed ? 'mixed' : checked}
      aria-label={label}
      className={`xl-cbx${checked && !mixed ? ' is-on' : ''}${mixed ? ' is-mixed' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="xl-cbx-box">{mixed ? <Minus /> : <Check />}</span>
    </button>
  )
}
