// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/ModelListItem.tsx` + `ModelListRow.tsx` — the
// row keeps the name + inline detail + right action cluster anatomy; the
// upstream model-logo avatar, FreeTrial tag and whole-row DELETE became: the
// monospace model id detail, our tag strip (type label / 推理 / 上下文 Nk
// with the （默认） suffix, R64), the enable Switch bound to the model
// override's `enabled` (R65), and the 编辑 button (card C8). Card C10
// (R69〔2026-12-05 补〕) re-added the upstream health-check status column as
// the shared dot + a per-row 检查 button (single-key probe via the
// `{modelId}` test route; no per-key popover). Card C12 (R70〔2026-12-05 补〕)
// added the 自定义 tag and the per-row 移除 button for `custom:true` models
// (the R51 DELETE route; synced rows keep the enable-switch idiom). heroui /
// lucide classes were remapped to design/ui-v1 tokens; glyphs are drawn
// locally (no lucide in web). R169 ⑤〔2026-12-26 补〕: under an api-mode
// provider the name gains a second line — the saved price readout
// 「输入 N · 输出 M <code> / 1M」 or the 未设价格 warning badge; other modes
// render neither (no greyed state).
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '@infinia/v2-ui'
import type { Currency, Model } from '@infinia/v2-protocol'

import type { ModelListCapabilityFilter } from './derived.js'
import { ModelHealthDot } from '../detail/health/status.js'
import type { ModelHealthStatus } from '../detail/health/types.js'

export interface ModelListItemProps {
  model: Model
  /** The effective reasoning fact (override or effectiveModels, R64). */
  reasoning: boolean
  /** The effective `enabled` (view field; absent = enabled, R48). */
  enabled: boolean
  /** Disabled while a PATCH is in flight or the pane has no Api. */
  disabled?: boolean
  /** True while this row's PATCH is in flight (R65). */
  pending?: boolean
  /** The shared page-session health view (R69); absent = unchecked. */
  healthStatus?: ModelHealthStatus | undefined
  /** R169 ⑤: the provider's currency while its mode is api; absent elsewhere. */
  pricingCurrency?: Currency | undefined
  onToggle(enabled: boolean): void
  /** The per-model edit drawer's seam; card C8 fills it (E131). */
  onEdit(model: Model): void
  /** The R69 per-row check seam; absent = no 检查 button. */
  onCheck?: ((model: Model) => void) | undefined
  /** The R70 custom-model removal seam; absent = no 移除 button. */
  onRemove?: ((model: Model) => void) | undefined
}

/** The filter-tab label of the model's kind (`chat` renders as 文本, R63). */
function typeFilterOf(model: Model): ModelListCapabilityFilter {
  const kind = model.kind ?? 'chat'
  return kind === 'chat' ? 'text' : kind
}

/** 上下文 Nk — N = Math.round(tokens / 1000) (R64/E129). */
export function formatContextWindowK(tokens: number): string {
  return `${Math.round(tokens / 1000)}k`
}

/** Stroke pencil for the 编辑 button (web draws its own icons). */
function PencilIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5"
    >
      <path d="m14.5 5.5 4 4L8 20H4v-4L14.5 5.5Z" />
      <path d="m12.5 7.5 4 4" />
    </svg>
  )
}

/** Stroke pulse for the R69 per-row 检查 button (drawn locally). */
function PulseIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5"
    >
      <path d="M3 12h4l2.5-6 4 12L16 12h5" />
    </svg>
  )
}

/** Stroke X for the R70 per-row 移除 button of custom models (drawn locally). */
function XIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5"
    >
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  )
}

const TAG_CLASS =
  'inline-flex items-center rounded-[var(--r-sm)] bg-[color:var(--bg-subtle)] px-1.5 py-0.5 ' +
  'text-[length:var(--fs-12)] leading-4 text-[color:var(--text-2)] whitespace-nowrap'

// R169 ⑤: the 未设价格 warning badge (Cherry amber, tokens.css).
const UNPRICED_CLASS =
  'inline-flex w-fit items-center rounded-[var(--r-sm)] bg-[color:var(--warning-soft)] px-1.5 py-0.5 ' +
  'text-[length:var(--fs-12)] leading-4 text-[color:var(--warning)] whitespace-nowrap'

const ACTION_BUTTON_CLASS =
  'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[13px] [&_svg]:w-[13px]'

/**
 * One model row (R64): display name + monospace id · tag strip · enable
 * switch · 编辑. The switch flips this model's override `enabled` through
 * the pane's PATCH flow; 编辑 hands the model to the (C8) drawer seam.
 * R70〔2026-12-05 补, card C12〕: a `custom:true` model shows the 自定义 tag
 * and — when the removal seam is wired — a per-row 移除 button that deletes
 * its override (only custom rows render it).
 */
export function ModelListItem({
  model,
  reasoning,
  enabled,
  disabled = false,
  pending = false,
  healthStatus,
  pricingCurrency,
  onToggle,
  onEdit,
  onCheck,
  onRemove,
}: ModelListItemProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="provider-model"
      data-model={model.id}
      className="flex min-w-0 items-center gap-2.5 px-3 py-1.5 text-[length:var(--fs-13)]"
    >
      {/* R169 ⑤: api mode puts the price readout (or the warning badge) on a
          second line under the name; other modes render neither. */}
      <div className="min-w-0 flex-1">
        <span className="block truncate text-[color:var(--text)]" title={model.label}>
          {model.label}
        </span>
        {pricingCurrency !== undefined ? (
          model.pricing !== undefined ? (
            <span
              data-part="model-pricing-line"
              className="block truncate text-[length:var(--fs-12)] leading-4 text-[color:var(--text-3)]"
            >
              {t('app.providers.models.item.priceLine', {
                input: String(model.pricing.input),
                output: String(model.pricing.output),
                currency: pricingCurrency,
              })}
            </span>
          ) : (
            <span data-part="model-unpriced" className={UNPRICED_CLASS}>
              {t('app.providers.models.item.unpriced')}
            </span>
          )
        ) : null}
      </div>
      <span data-part="model-id" className="font-mono text-[length:var(--fs-12)] text-[color:var(--text-3)]" title={model.id}>
        {model.id}
      </span>
      <span className="flex min-w-0 shrink-0 items-center gap-1">
        <span data-part="model-tag-type" className={TAG_CLASS}>
          {t(`app.providers.models.type.${typeFilterOf(model)}` as const)}
        </span>
        {reasoning ? (
          <span data-part="model-tag-reasoning" className={TAG_CLASS}>
            {t('app.providers.models.reasoning')}
          </span>
        ) : null}
        {/* R70: custom (override-only) models carry the 自定义 marker. */}
        {model.custom === true ? (
          <span data-part="model-tag-custom" className={TAG_CLASS}>
            {t('app.providers.models.custom')}
          </span>
        ) : null}
        <span data-part="model-tag-context" className={TAG_CLASS}>
          {t('app.setup.model.contextWindow', { tokens: formatContextWindowK(model.contextWindow) })}
          {model.contextWindowIsDefault === true ? (
            <span data-part="model-context-default" className="text-[color:var(--text-3)]">
              {t('app.providers.models.contextDefault')}
            </span>
          ) : null}
        </span>
      </span>
      {/* R69: the shared health dot (same state the dialog renders). */}
      <ModelHealthDot view={healthStatus === undefined ? undefined : { status: healthStatus }} modelName={model.label} />
      <Switch
        data-part="model-enabled-switch"
        aria-label={t('app.providers.models.item.enable', { model: model.id })}
        checked={enabled}
        disabled={disabled || pending}
        onCheckedChange={onToggle}
      />
      {onCheck !== undefined ? (
        <button
          type="button"
          data-part="model-check"
          aria-label={t('app.providers.health.check', { model: model.id })}
          disabled={disabled || pending || healthStatus === 'checking'}
          onClick={() => onCheck(model)}
          className={ACTION_BUTTON_CLASS}
        >
          <PulseIcon />
        </button>
      ) : null}
      {/* R70: only custom (override-only) rows can be removed. */}
      {onRemove !== undefined && model.custom === true ? (
        <button
          type="button"
          data-part="model-remove"
          aria-label={t('app.providers.models.item.remove', { model: model.id })}
          disabled={disabled || pending}
          onClick={() => onRemove(model)}
          className={ACTION_BUTTON_CLASS}
        >
          <XIcon />
        </button>
      ) : null}
      <button
        type="button"
        data-part="model-edit"
        aria-label={t('app.providers.models.item.edit', { model: model.id })}
        disabled={disabled || pending}
        onClick={() => onEdit(model)}
        className={ACTION_BUTTON_CLASS}
      >
        <PencilIcon />
      </button>
    </div>
  )
}
