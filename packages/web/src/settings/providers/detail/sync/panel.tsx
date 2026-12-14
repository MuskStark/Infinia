// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: the checkbox-row anatomy of upstream `ProviderSettings/ModelList/ModelSyncPreviewPanel.tsx` + `useModelListSyncSelections.ts` (selection state moved to the drawer) collapsed from the upstream searchable manage drawer (search box, capability tabs, derived groups, virtualized scroller, per-row add/remove buttons, stale filter) into the three fixed preview sections the sync preview route answers — 新增 / 保留（上游已下架）/ 未变化 with per-row checkboxes and section counts (specs/web R66); heroui/lucide classes remapped to design/ui-v1 tokens, selection applied via `POST …/models/sync {add,keep}` (S-15 R49).
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '@infinia/v2-ui'
import type { Model, ModelSyncPreview } from '@infinia/v2-protocol'

/** The filter-tab label of the model's kind (`chat` renders as 文本, R63). */
function typeLabel(model: Model): string {
  const kind = model.kind ?? 'chat'
  return kind === 'chat' ? 'text' : kind
}

export interface SyncPreviewPanelProps {
  preview: ModelSyncPreview
  /** The `added` ids the user checked (default: all). */
  selectedAddedIds: ReadonlySet<string>
  /** The `missing` ids the user checked = kept locally (default: all). */
  selectedMissingIds: ReadonlySet<string>
  /** Disables the rows while the apply request is in flight. */
  applying: boolean
  onToggleAdded(modelId: string, selected: boolean): void
  onToggleMissing(modelId: string, selected: boolean): void
}

const SECTION_CLASS = 'rounded-[var(--r-sm)] border border-[color:var(--border)]'
const SECTION_HEAD_CLASS =
  'flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-2 text-left ' +
  'text-[length:var(--fs-13)] font-medium text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const SECTION_COUNT_CLASS = 'text-[length:var(--fs-12)] font-normal text-[color:var(--text-3)]'
const ROW_CLASS =
  'flex cursor-pointer items-center gap-2.5 border-t border-[color:var(--border)] px-3 py-2 text-[length:var(--fs-13)] ' +
  'transition-colors hover:bg-[color:var(--bg-hover)]'
const NAME_CLASS = 'min-w-0 flex-1 truncate text-[color:var(--text)]'
const ID_CLASS = 'font-mono text-[length:var(--fs-12)] text-[color:var(--text-3)]'
const TAG_CLASS =
  'inline-flex items-center rounded-[var(--r-sm)] bg-[color:var(--bg-subtle)] px-1.5 py-0.5 ' +
  'text-[length:var(--fs-12)] leading-4 text-[color:var(--text-2)] whitespace-nowrap'
const UNCHANGED_CLASS = 'px-3 py-1.5 font-mono text-[length:var(--fs-12)] text-[color:var(--text-3)]'

/** One checkbox row of the added or missing section (R66). */
function SyncRow(props: {
  model: Model
  checked: boolean
  disabled: boolean
  ariaLabel: string
  onToggle(selected: boolean): void
}): ReactNode {
  const { t } = useTranslation()
  const checkboxId = `sync-model-${encodeURIComponent(props.model.id)}`
  return (
    <label htmlFor={checkboxId} data-part="sync-row" data-model={props.model.id} className={ROW_CLASS}>
      <Checkbox
        id={checkboxId}
        checked={props.checked}
        disabled={props.disabled}
        aria-label={props.ariaLabel}
        onCheckedChange={(checked) => {
          props.onToggle(checked === true)
        }}
      />
      <span className={NAME_CLASS}>{props.model.label}</span>
      <span className={ID_CLASS}>{props.model.id}</span>
      <span className={TAG_CLASS}>{t(`app.providers.models.type.${typeLabel(props.model)}` as const)}</span>
    </label>
  )
}

/**
 * The three preview sections (specs/web R66): 新增 (checked = written),
 * 保留 (checked = the stored entry the upstream no longer lists stays), and
 * the collapsed 未变化 id list; each section header carries its count.
 */
export function SyncPreviewPanel({
  preview,
  selectedAddedIds,
  selectedMissingIds,
  applying,
  onToggleAdded,
  onToggleMissing,
}: SyncPreviewPanelProps): ReactNode {
  const { t } = useTranslation()
  const [unchangedOpen, setUnchangedOpen] = useState(false)
  if (preview.added.length === 0 && preview.missing.length === 0 && preview.unchanged.length === 0) {
    return (
      <p data-part="sync-up-to-date" className="py-4 text-center text-[length:var(--fs-13)] text-[color:var(--text-3)]">
        {t('app.providers.sync.upToDate')}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {preview.added.length > 0 ? (
        <section data-part="sync-section-added" className={SECTION_CLASS}>
          <p className="flex items-center gap-2 px-3 py-2 text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
            {t('app.providers.sync.section.added')}
            <span className={SECTION_COUNT_CLASS}>· {preview.added.length}</span>
          </p>
          {preview.added.map((model) => (
            <SyncRow
              key={model.id}
              model={model}
              checked={selectedAddedIds.has(model.id)}
              disabled={applying}
              ariaLabel={t('app.providers.sync.row.add', { model: model.id })}
              onToggle={(selected) => {
                onToggleAdded(model.id, selected)
              }}
            />
          ))}
        </section>
      ) : null}
      {preview.missing.length > 0 ? (
        <section data-part="sync-section-missing" className={SECTION_CLASS}>
          <p className="flex items-center gap-2 px-3 py-2 text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
            {t('app.providers.sync.section.missing')}
            <span className={SECTION_COUNT_CLASS}>· {preview.missing.length}</span>
          </p>
          {preview.missing.map((model) => (
            <SyncRow
              key={model.id}
              model={model}
              checked={selectedMissingIds.has(model.id)}
              disabled={applying}
              ariaLabel={t('app.providers.sync.row.keep', { model: model.id })}
              onToggle={(selected) => {
                onToggleMissing(model.id, selected)
              }}
            />
          ))}
        </section>
      ) : null}
      {preview.unchanged.length > 0 ? (
        <section data-part="sync-section-unchanged" className={SECTION_CLASS}>
          <button
            type="button"
            className={SECTION_HEAD_CLASS}
            aria-expanded={unchangedOpen}
            aria-label={t('app.providers.sync.unchangedToggle')}
            onClick={() => {
              setUnchangedOpen((open) => !open)
            }}
          >
            {t('app.providers.sync.section.unchanged')}
            <span className={SECTION_COUNT_CLASS}>· {preview.unchanged.length}</span>
          </button>
          {unchangedOpen
            ? preview.unchanged.map((id) => (
                <p key={id} data-part="sync-unchanged-id" className={UNCHANGED_CLASS}>
                  {id}
                </p>
              ))
            : null}
        </section>
      ) : null}
    </div>
  )
}
