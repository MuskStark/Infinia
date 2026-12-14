/*
 * The searchable model panel (card U-E; measurements from Cherry
 * `ModelSelector` + `SelectorShell`: 400px panel, 36px search chrome, 440px
 * list with 8px vertical padding, 28px sticky group headers, 36px rows with
 * a 24px provider avatar and 9px capability pills, 32px footer row).
 * Keyboard handling lives with the owner — this file renders and reports.
 */
import { useTranslation } from 'react-i18next'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'

import { ProviderIcon } from '@infinia/v2-ui'

import { FOLLOW_ROW_KEY, type PickerRow, type PickerTag } from './data.js'
/** Cherry search chrome h-9 with a hairline under it (SelectorShell.tsx). */
const SEARCH_ROW_CLASS =
  'flex h-9 shrink-0 items-center gap-2 border-b border-[color:var(--border)] px-3'
const SEARCH_INPUT_CLASS =
  'h-7 min-w-0 flex-1 shrink-0 cursor-text border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text)] ' +
  'outline-none placeholder:text-[color:var(--text-3)]'
/** Cherry MODEL_SELECTOR_CONTENT_HEIGHT with the list's own scroll (440). */
const LIST_CLASS = 'h-[440px] min-h-0 flex-1 overflow-y-auto px-1 py-1'
/** Cherry group header (ModelSelector.tsx:938): h-7 / px-4 / 11px / muted. */
const GROUP_HEADER_CLASS =
  'sticky top-0 z-10 flex h-7 items-center bg-[color:var(--bg)] px-4 text-[11px] text-[color:var(--text-2)]'
/** Cherry MODEL_SELECTOR_ROW_CLASS (ModelSelectorRow.tsx:6) on our tokens. */
const ROW_CLASS =
  'relative flex h-[36px] w-full cursor-pointer items-center gap-1.5 rounded-[10px] px-2 py-0 text-left ' +
  'text-[length:var(--fs-12)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)]'
const ROW_ACTIVE_CLASS = 'bg-[color:var(--bg-hover)]'
const ROW_SELECTED_CLASS = 'bg-[color:var(--accent-soft)]'
/** The selected row's 3px accent bar, inset 4px top and bottom (card U-E). */
const SELECTED_BAR_CLASS =
  'absolute bottom-1 left-0 top-1 w-[3px] rounded-full bg-[color:var(--accent)]'
const ROW_TITLE_CLASS = 'min-w-0 truncate'
const ROW_TITLE_SELECTED_CLASS = 'text-[color:var(--accent)]'
const ROW_MUTED_CLASS = 'min-w-0 shrink truncate text-[color:var(--text-2)]'
/** Cherry ROW_TAG_SIZE 9 inside a --bg-muted pill (card U-E). */
const TAG_CLASS =
  'rounded-[var(--r-pill)] bg-[color:var(--bg-muted)] px-1.5 text-[9px] leading-[14px] text-[color:var(--text-2)]'
const ROW_AVATAR_FALLBACK_CLASS =
  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[color:var(--bg-subtle)] text-[length:var(--fs-12)] text-[color:var(--text-2)]'
/** The footer's full-width 32px row (Cherry SelectorShell bottom action). */
const FOOTER_CLASS = 'shrink-0 border-t border-[color:var(--border)] p-1'
const FOOTER_BUTTON_CLASS =
  'flex h-8 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2 text-left text-[length:var(--fs-12)] ' +
  'text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
/** The muted 12px line shown when nothing matches (card U-E). */
const NO_MATCH_CLASS =
  'px-3 py-4 text-center text-[length:var(--fs-12)] text-[color:var(--text-3)]'

/** Stroke magnifier (web draws its own icons — no lucide in web). */
function SearchGlyph(): ReactNode {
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
      className="h-3.5 w-3.5 shrink-0 text-[color:var(--text-3)]"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

/** Stroke sliders for the footer's configure row (drawn locally). */
function ConfigureGlyph(): ReactNode {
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
      className="h-3.5 w-3.5 shrink-0 text-[color:var(--text-3)]"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M19.1 4.9l-2.2 2.2M7.1 16.9l-2.2 2.2" />
    </svg>
  )
}

/** The 24px leading provider avatar: brand glyph, letter fallback otherwise. */
function RowAvatar({ row, name }: { row: PickerRow; name: string }): ReactNode {
  const presetId = row.provider === null ? null : (row.provider.presetId ?? row.provider.providerType)
  if (presetId !== null) {
    return <ProviderIcon presetId={presetId} name={name} className="h-6 w-6 shrink-0" />
  }
  return (
    <span role="img" aria-label={name} className={ROW_AVATAR_FALLBACK_CLASS}>
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

export interface PickerPanelProps {
  followRow: PickerRow | null
  /** Provider groups in display order (already search-filtered). */
  groups: Array<{ providerId: string; label: string; rows: PickerRow[] }>
  /** The model id marked 默认, when one is configured (trailing pill). */
  defaultModelId: string | null
  query: string
  onQueryChange(query: string): void
  /** The keyboard-highlighted row key (moved with ArrowUp/ArrowDown). */
  activeKey: string | null
  onChoose(row: PickerRow): void
  /** Focus lands here when the panel opens (card U-E autofocus). */
  inputRef: RefObject<HTMLInputElement | null>
  /** ArrowUp/ArrowDown/Enter move and pick without leaving the field. */
  onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>): void
  /** The listbox id the search input's aria wiring points at. */
  listboxId: string
  onConfigure(): void
}

/** One 36px selectable row; keyboard focus stays on the search field. */
function PickerOptionRow({
  row,
  active,
  isDefault,
  defaultLabel,
  optionId,
  onChoose,
  tagLabelOf,
}: {
  row: PickerRow
  active: boolean
  isDefault: boolean
  defaultLabel: string
  optionId: string
  onChoose(row: PickerRow): void
  tagLabelOf(tag: PickerTag): string
}): ReactNode {
  const selected = row.selected
  const rowClass = [
    ROW_CLASS,
    selected ? ROW_SELECTED_CLASS : active ? ROW_ACTIVE_CLASS : '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type="button"
      role="option"
      id={optionId}
      aria-selected={selected}
      tabIndex={-1}
      data-part="model-picker-option"
      data-model-id={row.modelId ?? ''}
      data-active={active || undefined}
      className={rowClass}
      onClick={() => onChoose(row)}
    >
      {selected ? <span aria-hidden="true" className={SELECTED_BAR_CLASS} /> : null}
      <RowAvatar row={row} name={row.providerLabel !== '' ? row.providerLabel : row.title} />
      <span data-part="model-picker-option-title" className={`${ROW_TITLE_CLASS}${selected ? ` ${ROW_TITLE_SELECTED_CLASS}` : ''}`}>
        {row.title}
      </span>
      {row.mutedTitle !== null ? <span className={ROW_MUTED_CLASS}>{row.mutedTitle}</span> : null}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {isDefault ? (
          <span data-part="picker-marker" data-kind={defaultLabel} className={TAG_CLASS}>
            {defaultLabel}
          </span>
        ) : null}
        {row.tags.map((tag) => (
          <span key={tag} data-part="model-picker-tag" data-tag={tag} className={TAG_CLASS}>
            {tagLabelOf(tag)}
          </span>
        ))}
      </span>
    </button>
  )
}

/**
 * The panel body inside the popover: search field on top, the 440px grouped
 * list, and the full-width configure row at the bottom (card U-E).
 */
export function PickerPanel({
  followRow,
  groups,
  defaultModelId,
  query,
  onQueryChange,
  activeKey,
  onChoose,
  onSearchKeyDown,
  inputRef,
  listboxId,
  onConfigure,
}: PickerPanelProps): ReactNode {
  const { t } = useTranslation()
  const defaultLabel = t('app.chat.picker.model.default')
  const tagLabelOf = (tag: PickerTag): string => t(`app.chat.header.modelPicker.tag.${tag}` as const)
  const optionIdOf = (row: PickerRow): string => `${listboxId}-option-${row.key}`

  return (
    <div
      data-part="model-picker-panel"
      className="flex max-h-full w-full flex-col overflow-hidden"
    >
      <div data-part="model-picker-search-row" className={SEARCH_ROW_CLASS}>
        <SearchGlyph />
        <input
          ref={inputRef}
          type="text"
          aria-label={t('app.chat.header.modelPicker.search')}
          placeholder={t('app.chat.header.modelPicker.search')}
          spellCheck={false}
          value={query}
          data-part="model-picker-search"
          aria-controls={listboxId}
          aria-activedescendant={
            activeKey === null ? undefined : `${listboxId}-option-${activeKey}`
          }
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onSearchKeyDown}
          className={SEARCH_INPUT_CLASS}
        />
      </div>
      <div id={listboxId} role="listbox" aria-label={t('app.chat.picker.model.label')} data-part="model-picker-list" className={LIST_CLASS}>
        {followRow !== null ? (
          <div data-part="model-picker-follow">
            <PickerOptionRow
              row={followRow}
              active={activeKey === FOLLOW_ROW_KEY}
              isDefault={false}
              defaultLabel={defaultLabel}
              optionId={optionIdOf(followRow)}
              onChoose={onChoose}
              tagLabelOf={tagLabelOf}
            />
          </div>
        ) : null}
        {groups.map((group) => (
          <div key={group.providerId} data-part="model-picker-group" data-provider={group.providerId}>
            <div data-part="model-picker-group-header" className={GROUP_HEADER_CLASS}>
              {group.label}
            </div>
            {group.rows.map((row) => (
              <PickerOptionRow
                key={row.key}
                row={row}
                active={activeKey === row.key}
                isDefault={row.modelId === defaultModelId}
                defaultLabel={defaultLabel}
                optionId={optionIdOf(row)}
                onChoose={onChoose}
                tagLabelOf={tagLabelOf}
              />
            ))}
          </div>
        ))}
        {followRow === null && groups.length === 0 ? (
          <p data-part="model-picker-no-match" className={NO_MATCH_CLASS}>
            {t('app.chat.header.modelPicker.noMatch')}
          </p>
        ) : null}
      </div>
      <div data-part="model-picker-footer" className={FOOTER_CLASS}>
        <button
          type="button"
          data-part="model-picker-configure"
          className={FOOTER_BUTTON_CLASS}
          onClick={onConfigure}
        >
          <ConfigureGlyph />
          <span className="min-w-0 flex-1 truncate">{t('app.chat.header.modelPicker.configure')}</span>
        </button>
      </div>
    </div>
  )
}
