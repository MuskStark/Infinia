// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: row helpers rebuilt on the U2
// appearance primitives — upstream's settingsControlClasses.field InputNumber
// rows, the % / k suffixed number fields, and card-title tooltips redrawn
// with the in-house hover hint (no portal dependency).
/*
 * Row-level helpers shared by the general and notifications pages (card U6,
 * specs/web/SPEC.md R86/R87): number-input rows and card titles with a hint
 * icon, over the same SettingRow rhythm as the appearance page. Rows here
 * render disabled values only — the pages they serve have no wired number
 * fields yet.
 */
import type { ReactNode } from 'react'

import { InputGroup, InputGroupAddon, InputGroupInputNumber, InputGroupText, InputNumber } from '@infinia/v2-ui'

import { InfoIcon } from '../appearance/icons.js'
import { SettingRow, SettingRowTitle, SettingTitle } from '../appearance/primitives.js'

/** The field width Cherry's settingsControlClasses.field gives number rows. */
const FIELD_CLASS = 'w-60 max-w-full shrink-0'

/** The narrower field the notification usage rows use (upstream w-28). */
const NARROW_FIELD_CLASS = 'w-28 shrink-0'

/**
 * The optional range props built conditionally — under
 * exactOptionalPropertyTypes an explicit `min={undefined}` is a type error.
 */
function rangeProps(
  min: number | undefined,
  max: number | undefined,
  step: number | undefined,
): { min?: number; max?: number; step?: number } {
  const props: { min?: number; max?: number; step?: number } = {}
  if (min !== undefined) props.min = min
  if (max !== undefined) props.max = max
  if (step !== undefined) props.step = step
  return props
}

/** Card title with the ⓘ hover hint (upstream's SettingTitle + HelpTooltip). */
export function CardTitleWithHint({ title, hint }: { title: string; hint: string }): ReactNode {
  return (
    <SettingTitle>
      <span className="flex items-center gap-1.5">
        {title}
        <span className="flex shrink-0 cursor-help text-[color:var(--text-3)]" title={hint} data-part="title-hint">
          <InfoIcon />
        </span>
      </span>
    </SettingTitle>
  )
}

/**
 * A number-input row rendering `value` (or the placeholder when null), e.g.
 * 保留最近消息数 / 提醒阈值. `suffix` '%' renders the inline-end % text the
 * compress threshold uses; 'k' renders the absolute right-aligned k the
 * daily token budget uses. Rows without an `onValueChange`/`onBlur` handler
 * stay disabled (rendered, not wired — R86); with one they are interactive
 * (the context card, specs/web R86 〔2026-12-13 修订〕).
 */
export function NumberFieldRow({
  label,
  hint,
  value,
  placeholder,
  min,
  max,
  step,
  suffix,
  narrow = false,
  testId,
  onValueChange,
  onBlur,
}: {
  label: string
  hint?: string
  value: number | null
  placeholder?: string
  min?: number
  max?: number
  step?: number
  suffix?: '%' | 'k' | undefined
  narrow?: boolean
  testId?: string
  onValueChange?: ((value: number | null) => void) | undefined
  onBlur?: ((value: number | null) => void) | undefined
}): ReactNode {
  const wired = onValueChange !== undefined || onBlur !== undefined
  const interactive: {
    onValueChange?: (value: number | null) => void
    onBlur?: (value: number | null) => void | Promise<unknown>
  } = {}
  if (onValueChange !== undefined) interactive.onValueChange = onValueChange
  if (onBlur !== undefined) interactive.onBlur = onBlur
  const field = (
    <div className={narrow ? NARROW_FIELD_CLASS : FIELD_CLASS}>
      {suffix === '%' ? (
        <InputGroup className="h-8 rounded-lg">
          <InputGroupInputNumber
            aria-label={label}
            className="px-2.5"
            value={value}
            placeholder={placeholder}
            {...rangeProps(min, max, step)}
            disabled={!wired}
            {...interactive}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>%</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      ) : suffix === 'k' ? (
        <div className="relative w-full">
          <InputNumber
            aria-label={`${label} (k)`}
            className="w-full pr-7"
            value={value}
            placeholder={placeholder}
            {...rangeProps(min, max, step)}
            disabled={!wired}
            {...interactive}
          />
          <span
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[length:var(--fs-13)] text-[color:var(--text-3)]"
            aria-hidden="true"
          >
            k
          </span>
        </div>
      ) : (
        <InputNumber
          aria-label={label}
          className="h-8 rounded-lg px-2.5"
          value={value}
          placeholder={placeholder}
          {...rangeProps(min, max, step)}
          disabled={!wired}
          {...interactive}
        />
      )}
    </div>
  )
  return (
    <SettingRow testId={testId}>
      <SettingRowTitle hint={hint}>{label}</SettingRowTitle>
      {field}
    </SettingRow>
  )
}
