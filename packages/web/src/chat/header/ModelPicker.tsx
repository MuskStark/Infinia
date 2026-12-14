/*
 * Model picker (card F2.12): a header pill opening a dropdown grouped by
 * provider (group label = provider name, i18n default-provider label when
 * the name is missing or empty), the default model marked 默认 and
 * the current selection pinned above every group. `value: null` means the
 * session follows the default model — the pill then reads 跟随默认 and the
 * pinned row carries the same label. Presentation follows design/ui-v1
 * (screens/chat-light.png, .pill rules in app.css); all copy is i18n. The
 * controlled value and its update live with the caller. Card U3
 * (specs/web R79) adds the `field` variant: Cherry's DefaultModelSelector
 * trigger (provider brand icon · model name · provider name · chevron in an
 * outline button) over the same dropdown, for the 默认模型 page.
 */
import { useTranslation } from 'react-i18next'
import type { Model, Provider } from '@infinia/v2-protocol'
import { ProviderIcon } from '@infinia/v2-ui'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@infinia/v2-ui'

import { ChevronDownIcon, ModelIcon } from './icons.js'

export interface ModelPickerProps {
  models: Model[]
  providers: Provider[]
  /** Session model id; `null` renders and pins the follow-default entry. */
  value: string | null
  /** Settings `chat.defaultModelId`; marked 默认 in its group when present. */
  defaultModelId: string | null
  onChange(modelId: string): void
  /**
   * Overrides the follow-default label shown while `value` is `null`
   * (specs/web R28: the settings page binds `value` to the default model
   * itself, where "follow default" makes no sense — it passes 未设置).
   * Absent keeps the chat header's follow-default wording unchanged.
   */
  unsetLabel?: string
  /**
   * R79: `field` renders Cherry's DefaultModelSelector trigger (brand icon
   * · model name · provider name · chevron) instead of the header pill;
   * `placeholder` is its unset label (请选择模型 on the 默认模型 page).
   */
  variant?: 'pill' | 'field'
  placeholder?: string
  /** R79: the rendered-not-wired rows pass `disabled` — no menu, no requests. */
  disabled?: boolean
}

interface ModelGroup {
  providerId: string
  label: string
  models: Model[]
}

// Card U4 (specs/web R83): the top-bar entries are ghost buttons now — the
// Cherry reference shows borderless icon+label+chevron triggers, not pills.
const PILL_CLASS =
  'inline-flex h-[30px] max-w-[240px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-2 ' +
  'text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'

// R79: Cherry's ModelSelectorTriggerButton — an outline field-height button
// carrying the model's provider brand icon, the model name, the muted
// provider name and the chevron.
const FIELD_CLASS =
  'inline-flex h-[30px] min-w-0 w-full max-w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--r-sm)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-left text-[length:var(--fs-13)] font-normal text-[color:var(--text)] ' +
  'transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'
const FIELD_PROVIDER_CLASS = 'max-w-[32%] shrink-0 truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]'

/** The 默认 / 当前 chip at the row's trailing edge. */
function Marker({ kind }: { kind: string }) {
  return (
    <span
      data-part="picker-marker"
      data-kind={kind}
      className="ml-auto rounded-[var(--r-pill)] border border-[color:var(--border)] px-1.5 text-[length:var(--fs-12)] leading-4 text-[color:var(--text-3)]"
    >
      {kind}
    </span>
  )
}

export function ModelPicker({
  models,
  providers,
  value,
  defaultModelId,
  onChange,
  unsetLabel,
  variant = 'pill',
  placeholder,
  disabled = false,
}: ModelPickerProps) {
  const { t } = useTranslation()

  const labelOf = (modelId: string): string =>
    models.find((candidate) => candidate.id === modelId)?.label ?? modelId

  // Second walkthrough fix 4: the group label is the provider's own name —
  // user data, shown as-is — and only a missing or empty name falls back to
  // the i18n default-provider label so a heading never renders blank.
  const providerLabel = (provider: Provider): string =>
    provider.name !== '' ? provider.name : t('app.chat.picker.model.defaultProvider')

  // Provider-ordered groups; the current model is pinned to the top instead
  // of its group, and models whose provider vanished share a trailing
  // unknown-provider group so they never disappear from the menu.
  const groups: ModelGroup[] = []
  const groupOf = (providerId: string, label: string): ModelGroup => {
    const found = groups.find((candidate) => candidate.providerId === providerId)
    if (found !== undefined) return found
    const created: ModelGroup = { providerId, label, models: [] }
    groups.push(created)
    return created
  }
  for (const provider of providers) groupOf(provider.id, providerLabel(provider))
  for (const model of models) {
    if (model.id === value) continue
    const provider = providers.find((candidate) => candidate.id === model.providerId)
    groupOf(
      model.providerId,
      provider !== undefined ? providerLabel(provider) : t('app.chat.picker.model.unknownProvider'),
    ).models.push(model)
  }

  const followDefaultLabel =
    unsetLabel ??
    (defaultModelId !== null
      ? t('app.chat.picker.model.followDefaultWith', { model: labelOf(defaultModelId) })
      : t('app.chat.picker.model.followDefault'))

  const triggerLabel = value !== null ? labelOf(value) : followDefaultLabel
  const visibleGroups = groups.filter((group) => group.models.length > 0)

  const select = (modelId: string): void => {
    if (modelId !== value) onChange(modelId)
  }

  // R79 (field variant): the selected model's provider drives the brand
  // icon and the muted provider name; unknown providers hide the slot.
  const selectedModel = value !== null ? (models.find((candidate) => candidate.id === value) ?? null) : null
  const selectedProvider =
    selectedModel !== null ? (providers.find((candidate) => candidate.id === selectedModel.providerId) ?? null) : null
  const fieldIconPresetId = selectedProvider?.presetId ?? null
  const fieldProviderName = selectedProvider?.name ?? ''

  const trigger =
    variant === 'field' ? (
      <button
        type="button"
        aria-label={t('app.chat.picker.model.label')}
        data-slot="model-picker"
        data-part="default-model-trigger"
        data-value={value ?? ''}
        disabled={disabled}
        className={FIELD_CLASS}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selectedModel !== null && fieldIconPresetId !== null ? (
            <ProviderIcon presetId={fieldIconPresetId} name={fieldProviderName} className="h-5 w-5 shrink-0" />
          ) : selectedModel !== null ? (
            <span
              role="img"
              aria-label={fieldProviderName}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--bg-subtle)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
            >
              {fieldProviderName.charAt(0).toUpperCase() || selectedModel.label.charAt(0).toUpperCase()}
            </span>
          ) : null}
          <span data-part="model-picker-label" className="min-w-0 flex-1 truncate">
            {selectedModel !== null ? selectedModel.label : (placeholder ?? followDefaultLabel)}
          </span>
          {selectedModel !== null && fieldProviderName !== '' ? (
            <span data-part="model-picker-provider" className={FIELD_PROVIDER_CLASS}>
              {fieldProviderName}
            </span>
          ) : null}
        </span>
        <span className="chevron inline-flex shrink-0 [&_svg]:h-3.5 [&_svg]:w-3.5">
          <ChevronDownIcon />
        </span>
      </button>
    ) : (
      <button
        type="button"
        aria-label={t('app.chat.picker.model.label')}
        data-slot="model-picker"
        data-value={value ?? ''}
        className={PILL_CLASS}
      >
        <ModelIcon />
        <span data-part="model-picker-label" className="truncate">
          {triggerLabel}
        </span>
        <ChevronDownIcon />
      </button>
    )

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={value ?? ''}>
          {value === null ? (
            <DropdownMenuRadioItem value="" data-part="model-picker-current">
              <span data-part="model-picker-current-label" className="truncate">
                {followDefaultLabel}
              </span>
              <Marker kind={t('app.chat.picker.model.current')} />
            </DropdownMenuRadioItem>
          ) : (
            <DropdownMenuRadioItem value={value} data-part="model-picker-current">
              <span className="truncate">{labelOf(value)}</span>
              {value === defaultModelId && <Marker kind={t('app.chat.picker.model.default')} />}
            </DropdownMenuRadioItem>
          )}
        </DropdownMenuRadioGroup>
        {models.length === 0 ? (
          <DropdownMenuItem disabled data-part="model-picker-empty">
            {t('app.chat.picker.model.empty')}
          </DropdownMenuItem>
        ) : null}
        {visibleGroups.length > 0 && <DropdownMenuSeparator />}
        {visibleGroups.map((group) => (
          <DropdownMenuGroup key={group.providerId}>
            <DropdownMenuLabel data-part="model-picker-group" data-provider={group.providerId}>
              {group.label}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={value ?? ''}>
              {group.models.map((model) => (
                <DropdownMenuRadioItem
                  key={model.id}
                  value={model.id}
                  onSelect={() => select(model.id)}
                  data-model-id={model.id}
                >
                  <span className="truncate">{model.label}</span>
                  {model.id === defaultModelId && <Marker kind={t('app.chat.picker.model.default')} />}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
