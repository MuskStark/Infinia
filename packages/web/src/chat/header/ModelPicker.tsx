/*
 * Model picker (card F2.12 → card U-E): a header pill opening Cherry's
 * searchable model panel — a search field on top, provider groups under
 * 28px sticky headers, 36px rows with a 24px provider avatar, the
 * `model | provider` label and 9px capability pills (Cherry ModelSelector
 * measurements; upstream reference is read-only, the code is ours). The
 * duplicated pinned "current" row of the old radio menu is gone: the
 * current model's own row is selected (accent-soft ground + 3px accent
 * bar), and the follow-default entry heads a small ungrouped block only
 * while a default model is configured. `value: null` means the session
 * follows the default model — the pill then reads 跟随默认. The controlled
 * value and its update live with the caller. Card U3 (specs/web R79) adds
 * the `field` variant: Cherry's DefaultModelSelector trigger over the same
 * panel, for the 默认模型 page. Card U-B (2026-12-14) retoned the trigger
 * after Cherry's SelectedModelsTrigger (20px provider avatar, truncated
 * `model name | provider name`, 28px entry geometry). Card W-H
 * (specs/web R167): the follow row's title and the field trigger's unset
 * label read 「跟随默认（<默认模型名>）」 while a default model exists
 * (E290), via the `followLabel` prop or derived from `defaultModelId`.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import type { Model, Provider } from '@infinia/v2-protocol'
import { Popover, PopoverContent, PopoverTrigger, ProviderIcon } from '@infinia/v2-ui'

import { ChevronDownIcon } from './icons.js'
import {
  capabilityTagsOf,
  FOLLOW_ROW_KEY,
  groupHasMatches,
  rowMatchesSearch,
  type PickerRow,
} from './model-picker/data.js'
import { PickerPanel } from './model-picker/panel.js'

export interface ModelPickerProps {
  models: Model[]
  providers: Provider[]
  /** Session model id; `null` renders and pins the follow-default entry. */
  value: string | null
  /** Settings `chat.defaultModelId`; marked 默认 in its group when present. */
  defaultModelId: string | null
  /**
   * Card V-F (audit's 10th known gap): `null` means "follow the default /
   * clear the override" — the follow-default row fires it instead of pinning
   * the default model's id. Model rows fire the model id as before.
   */
  onChange(modelId: string | null): void
  /**
   * Overrides the follow-default label shown while `value` is `null`
   * (specs/web R28: the settings page binds `value` to the default model
   * itself, where "follow default" makes no sense — it passes 未设置).
   * Absent keeps the chat header's follow-default wording unchanged.
   */
  unsetLabel?: string
  /**
   * Card W-H (specs/web R167): the richer follow-default label — the field
   * trigger renders it while `value` is `null` and a default model exists
   * (E290 ①: instead of the placeholder), and the follow row carries it as
   * its title. Absent, the 「跟随默认（<默认模型名>）」 wording derives from
   * `defaultModelId`, so the session header's follow row gains the name
   * without a caller change (E290 ③: no default model — no follow wording,
   * the placeholder stays). Role rows pass it; the 默认助手模型 row does not.
   */
  followLabel?: string | undefined
  /**
   * R79: `field` renders Cherry's DefaultModelSelector trigger (brand icon
   * · model name · provider name · chevron) instead of the header pill;
   * `placeholder` is its unset label (请选择模型 on the 默认模型 page).
   */
  variant?: 'pill' | 'field'
  placeholder?: string
  /** R79: the rendered-not-wired rows pass `disabled` — no panel, no requests. */
  disabled?: boolean
  /**
   * specs/web R169 ①〔2026-12-26 补〕: offer the follow row even while no
   * default assistant model is configured — for a role whose `null` does
   * not mean "follow the default model" (the 子代理模型 row follows the
   * session's own model instead). Its title is `unsetLabel`; the row then
   * carries no muted second line, since the role names no default model.
   */
  followAlways?: boolean | undefined
}

interface ModelGroup {
  providerId: string
  label: string
  rows: PickerRow[]
}

// Card U4 (specs/web R83): the top-bar entries are ghost buttons now — the
// Cherry reference shows borderless icon+label+chevron triggers, not pills.
// Card U-B retones them after ConversationTopBarPortal (h-7 / px-1.5) and
// ComposerControlScaffolding (`text-xs font-medium text-foreground`, muted
// icons): 28px high, 6px side padding, medium-weight foreground label; the
// chevron sits one muted step below it.
const PILL_CLASS =
  'inline-flex h-[28px] max-w-[240px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'
const PILL_CHEVRON_CLASS = 'inline-flex shrink-0 text-[color:var(--text-2)]'
// Card U-B (Cherry SelectedModelsTrigger: ModelAvatar size 20 + max-w-52
// label): the pill leads with the model's 20px provider avatar and truncates
// the label at 208px.
const PILL_LABEL_CLASS = 'max-w-[208px] truncate'
const PILL_AVATAR_FALLBACK_CLASS =
  'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--bg-subtle)] text-[length:var(--fs-12)] text-[color:var(--text-2)]'

// R79: Cherry's ModelSelectorTriggerButton — an outline field-height button
// carrying the model's provider brand icon, the model name, the muted
// provider name and the chevron.
const FIELD_CLASS =
  'inline-flex h-[30px] min-w-0 w-full max-w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--r-sm)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-left text-[length:var(--fs-13)] font-normal text-[color:var(--text)] ' +
  'transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'
const FIELD_PROVIDER_CLASS = 'max-w-[32%] shrink-0 truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]'

// Card U-E (Cherry MODEL_SELECTOR_WIDTH + the popover surface): the panel is
// 400px wide, anchored under the trigger, and clips its own rounded corners.
const PANEL_CONTENT_CLASS =
  'w-[400px] max-h-[var(--radix-popover-content-available-height)] overflow-hidden p-0'

export function ModelPicker({
  models,
  providers,
  value,
  defaultModelId,
  onChange,
  unsetLabel,
  followLabel,
  variant = 'pill',
  placeholder,
  disabled = false,
  followAlways = false,
}: ModelPickerProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listboxId = useId()

  const labelOf = (modelId: string): string =>
    models.find((candidate) => candidate.id === modelId)?.label ?? modelId

  // Second walkthrough fix 4: the group label is the provider's own name —
  // user data, shown as-is — and only a missing or empty name falls back to
  // the i18n default-provider label so a heading never renders blank.
  const providerLabel = (provider: Provider): string =>
    provider.name !== '' ? provider.name : t('app.chat.picker.model.defaultProvider')

  // Provider-ordered groups; models whose provider vanished share a trailing
  // unknown-provider group so they never disappear from the panel. Card U-E
  // keeps today's order and drops the old pinned-current row: the current
  // model is simply selected inside its group.
  const groups: ModelGroup[] = []
  const groupOf = (providerId: string, label: string): ModelGroup => {
    const found = groups.find((candidate) => candidate.providerId === providerId)
    if (found !== undefined) return found
    const created: ModelGroup = { providerId, label, rows: [] }
    groups.push(created)
    return created
  }
  for (const provider of providers) groupOf(provider.id, providerLabel(provider))
  for (const model of models) {
    const provider = providers.find((candidate) => candidate.id === model.providerId)
    const providerName =
      provider !== undefined ? providerLabel(provider) : t('app.chat.picker.model.unknownProvider')
    groupOf(model.providerId, providerName).rows.push({
      key: model.id,
      modelId: model.id,
      title: model.label,
      mutedTitle: `| ${providerName}`,
      provider: provider ?? null,
      providerLabel: providerName,
      selected: model.id === value,
      tags: capabilityTagsOf(model, provider ?? null),
      searchText: `${model.label} ${providerName}`,
    })
  }

  // Card U-E: the follow-default entry heads a small ungrouped block at the
  // top, only while a default model is configured — the label plus the
  // followed model's name in the muted second slot (未设置 replaces both,
  // specs/web R28). Card V-F: selecting it fires onChange(null) — "follow
  // the default / clear the override" — instead of pinning the default id.
  const followedModel =
    defaultModelId !== null ? (models.find((candidate) => candidate.id === defaultModelId) ?? null) : null
  const followedProvider =
    followedModel !== null ? (providers.find((candidate) => candidate.id === followedModel.providerId) ?? null) : null
  const followedProviderLabel =
    followedProvider !== null
      ? providerLabel(followedProvider)
      : followedModel !== null
        ? t('app.chat.picker.model.unknownProvider')
        : ''
  const followDefaultLabel =
    unsetLabel ??
    (defaultModelId !== null
      ? t('app.chat.picker.model.followDefaultWith', { model: labelOf(defaultModelId) })
      : t('app.chat.picker.model.followDefault'))
  // Card W-H (R167): the effective follow label — the caller's prop wins;
  // absent, the 「跟随默认（<model>）」 wording derives from the default
  // model, so the follow row title (and the field trigger) carry the name
  // without a caller change. No default model — no follow wording (E290 ③).
  const effectiveFollowLabel =
    followLabel ??
    (defaultModelId !== null
      ? t('app.chat.picker.model.followDefaultWith', { model: labelOf(defaultModelId) })
      : null)
  const followRow: PickerRow | null =
    defaultModelId === null && followAlways !== true
      ? null
      : {
          key: FOLLOW_ROW_KEY,
          modelId: null,
          title: unsetLabel ?? effectiveFollowLabel ?? t('app.chat.picker.model.followDefault'),
          mutedTitle: unsetLabel === undefined && defaultModelId !== null ? labelOf(defaultModelId) : null,
          provider: followedProvider,
          providerLabel: followedProviderLabel,
          selected: value === null,
          tags: [],
          searchText: `${followDefaultLabel} ${followedModel !== null ? `${followedModel.label} ` : ''}${followedProviderLabel}`,
        }

  const select = (modelId: string | null): void => {
    if (modelId !== value) onChange(modelId)
  }
  const choose = (row: PickerRow): void => {
    // Card U-E: every selection closes the panel; the change handler fires
    // only when the value actually moves (the old menu's discipline).
    // Card V-F: the follow row expresses following — `null` clears the
    // override. It only renders while a default model is configured.
    // Card W-H (E290 ②): on the settings page the follow row is the save
    // action — the field variant re-saves `null` even while already
    // following, so the whole-group PATCH fires; the pill keeps its no-op.
    if (row.modelId !== null) select(row.modelId)
    else if (value !== null) select(null)
    else if (variant === 'field') onChange(null)
    setOpen(false)
  }

  // Search (card U-E): case-insensitive across model and provider names, in
  // every group; a group with no match disappears whole.
  const visibleFollow = followRow !== null && rowMatchesSearch(followRow, query) ? followRow : null
  const visibleGroups = groups
    .filter((group) => groupHasMatches(group, query))
    .map((group) => ({ ...group, rows: group.rows.filter((row) => rowMatchesSearch(row, query)) }))
  const visibleRows: PickerRow[] = [
    ...(visibleFollow !== null ? [visibleFollow] : []),
    ...visibleGroups.flatMap((group) => group.rows),
  ]

  // Keyboard highlight (card U-E): it opens on the selected row, moves with
  // ArrowUp/ArrowDown (wrapping, like Cherry's useModelListKeyboardNav),
  // scrolls into view, and Enter picks without leaving the search field.
  const moveHighlight = (delta: 1 | -1): void => {
    if (visibleRows.length === 0) return
    setActiveKey((current) => {
      const index = visibleRows.findIndex((row) => row.key === current)
      const nextIndex = index < 0 ? 0 : (index + delta + visibleRows.length) % visibleRows.length
      return visibleRows[nextIndex]?.key ?? null
    })
  }
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // The Enter that commits an input-method composition confirms the typed
    // text; it must not also pick the highlighted model and close the panel.
    if (event.key === 'Enter' && event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const row = visibleRows.find((candidate) => candidate.key === activeKey)
      if (row !== undefined) choose(row)
    }
  }
  useEffect(() => {
    if (activeKey === null) return
    document.getElementById(`${listboxId}-option-${activeKey}`)?.scrollIntoView({ block: 'nearest' })
  }, [activeKey, listboxId])
  // A closed panel loses its transient state; reopening starts from the
  // selected row (Cherry's reset-on-close discipline).
  useEffect(() => {
    if (open) return
    setQuery('')
    setActiveKey(null)
  }, [open])

  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    if (nextOpen) {
      setQuery('')
      const selected = visibleRows.find((row) => row.selected)
      setActiveKey(selected?.key ?? visibleRows[0]?.key ?? null)
    }
  }

  const handleConfigure = (): void => {
    // Card U-E: the footer row opens the providers settings page — the same
    // route the existing settings entry for providers uses.
    setOpen(false)
    void navigate({ to: '/settings/$section', params: { section: 'providers' } })
  }

  // R79 (field variant): the selected model's provider drives the brand
  // icon and the muted provider name; unknown providers hide the slot.
  const selectedModel = value !== null ? (models.find((candidate) => candidate.id === value) ?? null) : null
  const selectedProvider =
    selectedModel !== null ? (providers.find((candidate) => candidate.id === selectedModel.providerId) ?? null) : null
  const fieldIconPresetId = selectedProvider?.presetId ?? null
  const fieldProviderName = selectedProvider?.name ?? ''

  // Card U-B (Cherry SelectedModelsTrigger): the header pill shows the
  // 20px provider avatar and a `model | provider` label — the avatar
  // resolves from the selected model's provider, and while the session
  // follows the default model the followed model lends its own avatar
  // (the 跟随默认 wording stays). Unknown providers fall back to the
  // letter avatar the panel rows render too.
  const pillModel = selectedModel ?? followedModel
  const pillProvider = pillModel !== null ? (providers.find((candidate) => candidate.id === pillModel.providerId) ?? null) : null
  const pillIconPresetId = pillProvider?.presetId ?? null
  const pillProviderName =
    pillProvider !== null
      ? providerLabel(pillProvider)
      : pillModel !== null
        ? t('app.chat.picker.model.unknownProvider')
        : ''
  const pillAvatar: ReactNode =
    pillModel === null ? null : pillIconPresetId !== null ? (
      <ProviderIcon presetId={pillIconPresetId} name={pillProviderName} className="h-5 w-5 shrink-0" />
    ) : (
      <span role="img" aria-label={pillProviderName} className={PILL_AVATAR_FALLBACK_CLASS}>
        {pillProviderName.charAt(0).toUpperCase() || pillModel.label.charAt(0).toUpperCase()}
      </span>
    )
  const pillLabel =
    selectedModel !== null
      ? `${selectedModel.label} | ${pillProviderName}`
      : value !== null
        ? labelOf(value)
        : followDefaultLabel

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
            {selectedModel !== null
              ? selectedModel.label
              : value === null && defaultModelId !== null && effectiveFollowLabel !== null
                ? effectiveFollowLabel
                : (placeholder ?? unsetLabel ?? followDefaultLabel)}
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
        {pillAvatar}
        <span data-part="model-picker-label" className={PILL_LABEL_CLASS} title={pillLabel}>
          {pillLabel}
        </span>
        <span className={PILL_CHEVRON_CLASS}>
          <ChevronDownIcon />
        </span>
      </button>
    )

  return (
    // Card U-E: the panel is a modal popover (Radix traps focus inside,
    // closes on Escape / outside pointerdown / selection) anchored under the
    // trigger; the trigger's aria moves to haspopup="dialog".
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className={PANEL_CONTENT_CLASS}
        onOpenAutoFocus={(event) => {
          // The search field takes focus the moment the panel opens.
          event.preventDefault()
          inputRef.current?.focus()
        }}
        data-part="model-picker-content"
      >
        <PickerPanel
          activeKey={activeKey}
          defaultModelId={defaultModelId}
          followRow={visibleFollow}
          groups={visibleGroups}
          inputRef={inputRef}
          listboxId={listboxId}
          query={query}
          onChoose={choose}
          onConfigure={handleConfigure}
          onQueryChange={setQuery}
          onSearchKeyDown={handleSearchKeyDown}
        />
      </PopoverContent>
    </Popover>
  )
}
