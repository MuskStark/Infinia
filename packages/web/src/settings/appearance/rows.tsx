/*
 * Row-level controls for the appearance page (card U2, specs/web/SPEC.md
 * R71): the label-left / control-right compositions over the SettingRow
 * primitive — a labelled switch (Cherry's SettingSwitch shape) and a
 * 220px select (Cherry's w-[220px] SelectTrigger). Rows for features we do
 * not have render with disabled controls (never fake behaviour).
 */
import type { ReactNode } from 'react'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from '@infinia/v2-ui'

import { SettingRow, SettingRowTitle } from './primitives.js'

export interface SelectOption {
  value: string
  label: string
}

/** A switch row; `checked` pins the rendered state, `disabled` dims it.
 *  `onCheckedChange` wires the row (card U11) — rows without it stay inert. */
export function SwitchRow({
  label,
  hint,
  checked,
  disabled = false,
  testId,
  onCheckedChange,
}: {
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  testId?: string
  onCheckedChange?: ((checked: boolean) => void) | undefined
}): ReactNode {
  return (
    <SettingRow testId={testId}>
      <SettingRowTitle hint={hint}>{label}</SettingRowTitle>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange ?? (() => {})}
      />
    </SettingRow>
  )
}

/** A select row rendering `value`; disabled rows never open.
 *  `onValueChange` wires the row (card U11) — rows without it stay inert. */
export function SelectRow({
  label,
  hint,
  value,
  options,
  disabled = false,
  className = 'w-[220px]',
  onValueChange,
}: {
  label: string
  hint?: string
  value: string
  options: readonly SelectOption[]
  disabled?: boolean
  className?: string
  onValueChange?: ((value: string) => void) | undefined
}): ReactNode {
  return (
    <SettingRow>
      <SettingRowTitle hint={hint}>{label}</SettingRowTitle>
      <Select value={value} disabled={disabled} onValueChange={onValueChange}>
        <SelectTrigger aria-label={label} size="sm" className={className}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} className="text-[length:var(--fs-13)]">
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  )
}
