/*
 * Subagent-model pill (specs/web/SPEC.md R169 ②): a SessionControls entry
 * after the reasoning-effort pill. The session's `subagentModel`
 * (specs/session R27) pins the model `task` child sessions use; `null`
 * follows the global `ext.models.subagentModelId` role (specs/settings
 * R44), then the session's own model. The pill reads the pinned model's
 * label, or a muted 子代理模型 while following. Clicking opens the model
 * picker's searchable panel with a fixed first entry 跟随默认 whose muted
 * second line names the global role's model, or — while the role is unset
 * and economy mode hands an auto model in (specs/economy R7, E9) — reads
 * 经济模式 · 自动：<模型名>, falling back to 使用当前会话模型. An explicit
 * role always wins over the economy label (specs/economy R4). Choosing
 * 跟随默认 fires only while the session currently pins one — an
 * already-following session sends no request (E291); the change itself
 * only reaches subagents created afterwards (the pill's tooltip says so).
 * Presentation mirrors ModelPicker.tsx's pill + panel and
 * ReasoningPicker.tsx's entry tone; all copy is i18n. The controlled value
 * and its update live with the caller.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import type { Model, Provider } from '@infinia/v2-protocol'
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from '@infinia/v2-ui'

import { ChevronDownIcon } from './icons.js'
import {
  capabilityTagsOf,
  FOLLOW_ROW_KEY,
  groupHasMatches,
  rowMatchesSearch,
  type PickerRow,
} from './model-picker/data.js'
import { PickerPanel } from './model-picker/panel.js'

export interface SubagentModelPickerProps {
  models: Model[]
  providers: Provider[]
  /** The session's `subagentModel`; `null` follows the global role (R27). */
  value: string | null
  /** Settings `ext.models.subagentModelId`; the follow entry's second line. */
  globalModelId: string | null
  /** Settings `chat.defaultModelId`; marked 默认 in its group when present. */
  defaultModelId: string | null
  /**
   * specs/economy R7: the label of the model the economy automatic step
   * would pick, handed in only while economy mode is on and nothing is
   * pinned; `null` (or empty) keeps the plain 使用当前会话模型 line.
   */
  autoModelLabel?: string | null
  onChange(modelId: string | null): void
  disabled?: boolean
}

interface ModelGroup {
  providerId: string
  label: string
  rows: PickerRow[]
}

// ReasoningPicker's Cherry top-bar entry tone (R169 ② keeps the row's
// geometry): 28px entry, 6px side padding, 12px medium foreground label;
// icon and chevron one muted step below (--text-2). The colorless geometry
// is shared with EconomyToggle's pill (specs/economy R2); this pill adds
// its plain tone below.
export const PILL_CLASS =
  'inline-flex h-[28px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'
const PILL_PLAIN_TONE_CLASS = 'text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]'
const PILL_MUTED_ICON_CLASS = 'inline-flex shrink-0 text-[color:var(--text-2)]'
// R169 ②: while the session follows, the pill's text is the muted 子代理模型.
const PILL_MUTED_LABEL_CLASS = 'text-[color:var(--text-2)]'

// ModelPicker's panel surface (card U-E): 400px wide, anchored under the
// trigger, clipping its own rounded corners.
const PANEL_CONTENT_CLASS =
  'w-[400px] max-h-[var(--radix-popover-content-available-height)] overflow-hidden p-0'

/** Fork glyph — the subagent entry (R169 ②); colors come from the pill. */
function SubagentGlyph(): ReactNode {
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
    >
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="12" cy="18" r="2.5" />
      <path d="M6 8.5v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
      <path d="M12 11.5V15.5" />
    </svg>
  )
}

export function SubagentModelPicker({
  models,
  providers,
  value,
  globalModelId,
  defaultModelId,
  autoModelLabel = null,
  onChange,
  disabled = false,
}: SubagentModelPickerProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listboxId = useId()

  const labelOf = (modelId: string): string =>
    models.find((candidate) => candidate.id === modelId)?.label ?? modelId

  // Second walkthrough fix 4 (ModelPicker): the group label is the provider's
  // own name — user data — with an i18n fallback so a heading never blanks.
  const providerLabel = (provider: Provider): string =>
    provider.name !== '' ? provider.name : t('app.chat.picker.model.defaultProvider')

  // Provider-ordered groups as in ModelPicker; models whose provider vanished
  // share a trailing unknown-provider group so they never disappear.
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

  // R169 ②: the fixed first entry 跟随默认 — its muted second line names the
  // global role's model; while the role is unset it reads the economy auto
  // line when economy mode hands a model in (specs/economy R7, E9 — explicit
  // always wins, R4), else 使用当前会话模型.
  const followedModel =
    globalModelId !== null ? (models.find((candidate) => candidate.id === globalModelId) ?? null) : null
  const followedProvider =
    followedModel !== null ? (providers.find((candidate) => candidate.id === followedModel.providerId) ?? null) : null
  const followedProviderLabel =
    followedProvider !== null
      ? providerLabel(followedProvider)
      : followedModel !== null
        ? t('app.chat.picker.model.unknownProvider')
        : ''
  const followMutedTitle =
    followedModel !== null
      ? followedModel.label
      : globalModelId === null && autoModelLabel !== null && autoModelLabel !== ''
        ? t('app.chat.picker.subagent.autoModel', { model: autoModelLabel })
        : t('app.chat.picker.subagent.followSessionModel')
  const followRow: PickerRow = {
    key: FOLLOW_ROW_KEY,
    modelId: null,
    title: t('app.chat.picker.model.followDefault'),
    mutedTitle: followMutedTitle,
    provider: followedProvider,
    providerLabel: followedProviderLabel,
    selected: value === null,
    tags: [],
    searchText: `${t('app.chat.picker.model.followDefault')} ${
      followedModel !== null ? `${followedModel.label} ` : ''
    }${followedProviderLabel}`,
  }

  // E291: choosing 跟随默认 fires only while the session pins a model — an
  // already-following session closes the panel without touching the server.
  const choose = (row: PickerRow): void => {
    if (row.modelId !== null) {
      if (row.modelId !== value) onChange(row.modelId)
    } else if (value !== null) {
      onChange(null)
    }
    setOpen(false)
  }

  // Search and keyboard highlight, as in ModelPicker (card U-E).
  const visibleFollow = rowMatchesSearch(followRow, query) ? followRow : null
  const visibleGroups = groups
    .filter((group) => groupHasMatches(group, query))
    .map((group) => ({ ...group, rows: group.rows.filter((row) => rowMatchesSearch(row, query)) }))
  const visibleRows: PickerRow[] = [
    ...(visibleFollow !== null ? [visibleFollow] : []),
    ...visibleGroups.flatMap((group) => group.rows),
  ]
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
    setOpen(false)
    void navigate({ to: '/settings/$section', params: { section: 'providers' } })
  }

  const pillLabel = value !== null ? labelOf(value) : t('app.chat.picker.subagent.label')

  return (
    // R169 ②: the pill's tooltip states that the change only reaches
    // subagents created afterwards. The tooltip wraps just the trigger (the
    // DefaultModelPage help-icon pattern); the popover stays the outermost
    // primitive so its content keeps its anchor context.
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      <Tooltip content={t('app.chat.picker.subagent.hint')}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('app.chat.picker.subagent.label')}
            data-slot="subagent-model-picker"
            data-part="subagent-model-picker"
            data-value={value ?? ''}
            disabled={disabled}
            className={`${PILL_CLASS} ${PILL_PLAIN_TONE_CLASS}`}
          >
            <span className={PILL_MUTED_ICON_CLASS}>
              <SubagentGlyph />
            </span>
            <span
              data-part="subagent-model-picker-label"
              title={pillLabel}
              className={value === null ? PILL_MUTED_LABEL_CLASS : undefined}
            >
              {pillLabel}
            </span>
            <span className={PILL_MUTED_ICON_CLASS}>
              <ChevronDownIcon />
            </span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="start"
        sideOffset={4}
        className={PANEL_CONTENT_CLASS}
        onOpenAutoFocus={(event) => {
          // The search field takes focus the moment the panel opens.
          event.preventDefault()
          inputRef.current?.focus()
        }}
        data-part="subagent-model-picker-content"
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
