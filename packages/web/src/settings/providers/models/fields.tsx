// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: trimmed port of upstream
// `ModelList/ModelDrawer/ModelBasicFields.tsx` + `ModelContextWindowFields.tsx`
// (+ the purpose/effort controls of `EditModelDrawer.tsx`) — the field
// anatomy (label, control, helper, inline error) is kept; the group field,
// endpoint-type chips, classification controls, pricing fields and the quick
// preset chips were dropped (specs/web R67), the id field gained the R68
// synced-candidates datalist, the upstream InputNumber became a plain input,
// and heroui/lucide classes were remapped to design/ui-v1 tokens (web draws
// no lucide; the effort labels reuse the chat header's reasoning keys).
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox, Switch } from '@infinia/v2-ui'
import type { ChatCompatRule, ModelKind, ModelPricing, ReasoningEffort } from '@infinia/v2-protocol'
import { ChatCompatRules } from '@infinia/v2-protocol'

import { MODEL_PURPOSES, type EffortChoice, type ModelIdError, type TriStateReasoning } from './purpose.js'

const FIELD_CLASS = 'flex min-w-0 flex-col gap-1'

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text)]'

const LABEL_UNIT_CLASS = 'font-normal text-[color:var(--text-3)]'

const CONTROL_CLASS =
  'h-8 w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const ERROR_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--danger)]'

const EFFECTIVE_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

/** One labelled field row: label, control, then the effective hint / error. */
export function DrawerField({
  part,
  label,
  labelUnit,
  error,
  errorPart,
  hint,
  hintPart,
  children,
}: {
  part: string
  label: string
  /** R169 ④: a muted unit suffix rendered beside the label (e.g. the price unit). */
  labelUnit?: string | undefined
  error?: string | undefined
  errorPart?: string | undefined
  hint?: string | undefined
  hintPart?: string | undefined
  children: ReactNode
}): ReactNode {
  return (
    <div data-part={part} className={FIELD_CLASS}>
      <span className={LABEL_CLASS}>
        {label}
        {labelUnit !== undefined ? <span className={LABEL_UNIT_CLASS}> {labelUnit}</span> : null}
      </span>
      {children}
      {hint !== undefined ? (
        <span data-part={hintPart} className={EFFECTIVE_CLASS}>
          {hint}
        </span>
      ) : null}
      {error !== undefined ? (
        <span data-part={errorPart} className={ERROR_CLASS}>
          {error}
        </span>
      ) : null}
    </div>
  )
}

/** 模型 ID — read-only in edit mode; editable with free input in add mode (R68/R70). */
export function ModelIdField({
  value,
  disabled,
  suggestions,
  error,
  onChange,
}: {
  value: string
  disabled: boolean
  suggestions: readonly string[]
  error?: ModelIdError | undefined
  onChange(value: string): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField
      part="model-field-id"
      label={t('app.providers.models.drawer.id')}
      error={error !== undefined ? idErrorText(t, error) : undefined}
      errorPart={error !== undefined ? 'model-id-error' : undefined}
    >
      <input
        aria-label={t('app.providers.models.drawer.id')}
        className={`${CONTROL_CLASS} font-mono`}
        value={value}
        list={disabled ? undefined : 'model-id-suggestions'}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={disabled ? undefined : t('app.providers.models.drawer.idPlaceholder')}
        aria-invalid={error !== undefined}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      {disabled ? null : (
        <datalist id="model-id-suggestions">
          {suggestions.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
      )}
    </DrawerField>
  )
}

/** The R70 inline reasons, in validation order (the R68 `unknown` case is gone). */
function idErrorText(
  t: (key: string) => string,
  error: ModelIdError,
): string {
  if (error === 'required') return t('app.providers.models.id.required')
  if (error === 'invalid') return t('app.providers.models.id.invalid')
  return t('app.providers.models.id.taken')
}

/** 显示名称 (≤ 80 characters; empty = the entry carries no displayName). */
export function ModelDisplayNameField({
  value,
  error,
  onChange,
}: {
  value: string
  error?: 'tooLong' | undefined
  onChange(value: string): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField
      part="model-field-display-name"
      label={t('app.providers.models.drawer.displayName')}
      error={error !== undefined ? t('app.providers.models.field.displayNameTooLong') : undefined}
      errorPart={error !== undefined ? 'model-display-name-error' : undefined}
    >
      <input
        aria-label={t('app.providers.models.drawer.displayName')}
        className={CONTROL_CLASS}
        value={value}
        autoComplete="off"
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </DrawerField>
  )
}

/** 类型 — the five-kind segmented radio (R63 labels; the chosen kind always saves). */
export function ModelKindField({
  value,
  onChange,
}: {
  value: ModelKind
  onChange(kind: ModelKind): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField part="model-field-kind" label={t('app.providers.models.drawer.kind')}>
      <div role="group" aria-label={t('app.providers.models.drawer.kind')} className="flex flex-wrap gap-1.5">
        {MODEL_PURPOSES.map((kind) => {
          const on = kind === value
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={on}
              data-value={kind}
              onClick={() => {
                onChange(kind)
              }}
              className={
                on
                  ? 'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent-soft)] px-2.5 text-[length:var(--fs-12)] font-medium text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
                  : 'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
              }
            >
              {t(`app.providers.models.type.${kind === 'chat' ? 'text' : kind}` as const)}
            </button>
          )
        })}
      </div>
    </DrawerField>
  )
}

/** One positive-integer limit input; empty = inherit, placeholder = the current value. */
export function ModelLimitField({
  part,
  label,
  value,
  placeholder,
  effective,
  error,
  onChange,
}: {
  part: 'model-field-context' | 'model-field-max-output'
  label: string
  value: string
  placeholder: string
  effective?: string | undefined
  error?: boolean | undefined
  onChange(value: string): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField
      part={part}
      label={label}
      hint={effective}
      hintPart={`${part}-effective`}
      error={error ? (part === 'model-field-context' ? t('app.providers.models.field.contextInvalid') : t('app.providers.models.field.maxOutputInvalid')) : undefined}
      errorPart={part === 'model-field-context' ? 'model-context-error' : 'model-max-output-error'}
    >
      <input
        aria-label={label}
        className={CONTROL_CLASS}
        value={value}
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        aria-invalid={error === true}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </DrawerField>
  )
}

/** 推理 — the tri-state select; inherit deletes the field (the override has no null). */
export function ModelReasoningField({
  value,
  effective,
  onChange,
}: {
  value: TriStateReasoning
  effective?: string | undefined
  onChange(value: TriStateReasoning): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField
      part="model-field-reasoning"
      label={t('app.providers.models.drawer.reasoning')}
      hint={effective}
      hintPart="model-field-reasoning-effective"
    >
      <select
        aria-label={t('app.providers.models.drawer.reasoning')}
        className={`${CONTROL_CLASS} cursor-pointer`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value as TriStateReasoning)
        }}
      >
        <option value="inherit">{t('app.providers.models.drawer.inherit')}</option>
        <option value="true">{t('app.providers.models.drawer.on')}</option>
        <option value="false">{t('app.providers.models.drawer.off')}</option>
      </select>
    </DrawerField>
  )
}

const EFFORTS: readonly ReasoningEffort[] = ['minimal', 'low', 'medium', 'high']

/** 默认思考强度 — inherit or one of the four R20 efforts (labels from the chat header). */
export function ModelEffortField({
  value,
  onChange,
}: {
  value: EffortChoice
  onChange(value: EffortChoice): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField part="model-field-effort" label={t('app.providers.models.drawer.effort')}>
      <select
        aria-label={t('app.providers.models.drawer.effort')}
        className={`${CONTROL_CLASS} cursor-pointer`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value as EffortChoice)
        }}
      >
        <option value="inherit">{t('app.providers.models.drawer.inherit')}</option>
        {EFFORTS.map((effort) => (
          <option key={effort} value={effort}>
            {t(`app.chat.picker.reasoning.${effort}` as const)}
          </option>
        ))}
      </select>
    </DrawerField>
  )
}

/** 兼容规则 — the three protocol checkboxes (R14's original identity is the rule name). */
export function ModelCompatField({
  checked,
  onToggle,
}: {
  checked: readonly ChatCompatRule[]
  onToggle(rule: ChatCompatRule): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <DrawerField part="model-field-compat" label={t('app.providers.models.drawer.compat')}>
      <div className="flex flex-col gap-1">
        {ChatCompatRules.map((rule) => (
          <label
            key={rule}
            className="flex cursor-pointer items-center gap-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]"
          >
            <Checkbox
              checked={checked.includes(rule)}
              aria-label={rule}
              onCheckedChange={() => {
                onToggle(rule)
              }}
            />
            <span className="font-mono text-[length:var(--fs-12)]">{rule}</span>
          </label>
        ))}
      </div>
    </DrawerField>
  )
}

/** 启用 — on = the entry carries no `enabled` (absent = enabled, R48); off = false. */
export function ModelEnabledField({
  checked,
  onChange,
}: {
  checked: boolean
  onChange(enabled: boolean): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="model-field-enabled" className="flex items-center justify-between gap-3">
      <span className={LABEL_CLASS}>{t('app.providers.models.drawer.enabled')}</span>
      <Switch
        aria-label={t('app.providers.models.drawer.enabled')}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// R169 ④: the model drawer's price fields (api-mode providers only).
// ---------------------------------------------------------------------------

/** Why one price leg's draft is rejected (R169 ④: negatives/non-numbers, pair rule). */
export type PricingDraftError = 'invalid' | 'incomplete'

/** The parsed pair of price drafts (R169 ④): empty removes, valid saves, error blocks. */
export type PricingDraft =
  | { kind: 'empty' }
  | { kind: 'valid'; pricing: ModelPricing }
  | { kind: 'error'; input?: PricingDraftError | undefined; output?: PricingDraftError | undefined }

/** One leg's rejection: empty while the other is filled = the pair rule, else non-negative finite. */
function pricingLegError(draft: string, otherFilled: boolean): PricingDraftError | undefined {
  const trimmed = draft.trim()
  if (trimmed === '') return otherFilled ? 'incomplete' : undefined
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0) return 'invalid'
  return undefined
}

/**
 * The two price drafts (R169 ④): both empty = clear the saved `pricing`;
 * both valid non-negative numbers = save; anything else is an inline error
 * per leg — a negative or non-number is `invalid`, exactly one leg filled is
 * `incomplete` (the pair must be filled together). Nothing valid = nothing sent.
 */
export function parsePricingDraft(inputDraft: string, outputDraft: string): PricingDraft {
  const inputFilled = inputDraft.trim() !== ''
  const outputFilled = outputDraft.trim() !== ''
  if (!inputFilled && !outputFilled) return { kind: 'empty' }
  const input = pricingLegError(inputDraft, outputFilled)
  const output = pricingLegError(outputDraft, inputFilled)
  if (input === undefined && output === undefined) {
    return { kind: 'valid', pricing: { input: Number(inputDraft.trim()), output: Number(outputDraft.trim()) } }
  }
  return {
    kind: 'error',
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
  }
}

/** One price leg field (R169 ④): the label and helper both carry the currency unit. */
export function ModelPricingField({
  leg,
  value,
  unit,
  error,
  onChange,
}: {
  leg: 'input' | 'output'
  value: string
  /** The 「<symbol> / 100 万 token」 unit, beside the label and in the helper line. */
  unit: string
  error?: PricingDraftError | undefined
  onChange(value: string): void
}): ReactNode {
  const { t } = useTranslation()
  const label = t(`app.providers.models.drawer.pricing.${leg}` as const)
  return (
    <DrawerField
      part={`model-field-pricing-${leg}`}
      label={label}
      labelUnit={unit}
      hint={unit}
      hintPart={`model-field-pricing-${leg}-unit`}
      error={
        error === 'invalid'
          ? t('app.providers.models.drawer.pricing.invalid')
          : error === 'incomplete'
            ? t('app.providers.models.drawer.pricing.pair')
            : undefined
      }
      errorPart={error !== undefined ? `model-pricing-${leg}-error` : undefined}
    >
      <input
        aria-label={label}
        className={CONTROL_CLASS}
        value={value}
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={error !== undefined}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </DrawerField>
  )
}
