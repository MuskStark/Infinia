// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the preset branch of upstream
// `ProviderEditorDrawer.tsx` (PresetInstancePicker + the preset-select
// handler) rebuilt as one controlled field — a trigger + inline searchable
// panel over the bundled catalogue instead of the upstream Combobox, with
// the 不使用预设 (unlink) row and the R61 link-hint added and the
// instance-topology branches dropped. Selection logic (create prefills
// type+host+presetId; edit links presetId only) lives in use-editor.ts.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ProviderIcon } from '@infinia/v2-ui'

import { PROVIDER_PRESETS, providerPresetOf, type ProviderPreset } from '../presets.js'
import { splitKeywords } from '../list/search.js'

export interface PresetPickerFieldProps {
  /** The linked preset id, or `null` for a custom provider. */
  value: string | null
  /** R61: the grey 「关联到预置」 hint (editing an unlinked provider). */
  showLinkHint: boolean
  /** `null` = 不使用预设; the hook decides prefill vs link-only per mode. */
  onSelect(preset: ProviderPreset | null): void
}

const LABEL_CLASS = 'mb-1 block text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const TRIGGER_CLASS =
  'flex h-8 w-full max-w-[360px] cursor-pointer items-center gap-2 rounded-[var(--r-sm)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-left text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none'

const TRIGGER_NONE_CLASS = 'text-[color:var(--text-3)]'

const PANEL_CLASS =
  'mt-1 w-full max-w-[360px] rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] ' +
  'p-1 shadow-[var(--focus)]'

const SEARCH_CLASS =
  'h-8 w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const OPTION_CLASS =
  'mt-1 flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--r-sm)] border-0 px-2 py-1.5 text-left ' +
  'text-[length:var(--fs-13)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none'

const NONE_CLASS = `text-[color:var(--text-2)] ${OPTION_CLASS}`

const EMPTY_CLASS = 'px-2 py-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]'

const HINT_CLASS = 'mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]'

/** Stroke chevron-down for the trigger (no lucide in web). */
function ChevronDownIcon() {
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
      className="ml-auto h-4 w-4 shrink-0 text-[color:var(--text-3)]"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

/**
 * The 预设 field of the editor drawer (specs/web R61, card C6): a trigger
 * showing the current preset (or 不使用预设) over an inline searchable
 * catalogue panel. Search mirrors the R57 keyword discipline over preset
 * id/name/description; picking a row just reports it — the create-prefill
 * vs edit-link-only decision is the hook's.
 */
export function PresetPickerField({ value, showLinkHint, onSelect }: PresetPickerFieldProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const selected = value !== null ? providerPresetOf(value) : undefined

  const keywords = splitKeywords(query)
  const results = PROVIDER_PRESETS.filter((preset) => {
    if (keywords.length === 0) return true
    const haystack = `${preset.id} ${preset.name} ${preset.description}`.toLowerCase()
    return keywords.every((keyword) => haystack.includes(keyword))
  })

  const pick = (preset: ProviderPreset | null): void => {
    onSelect(preset)
    setOpen(false)
    setQuery('')
  }

  return (
    <div data-part="provider-editor-preset">
      <label className={LABEL_CLASS} htmlFor="provider-editor-preset-trigger">
        {t('app.providers.editor.preset')}
      </label>
      <button
        id="provider-editor-preset-trigger"
        type="button"
        data-part="provider-editor-preset-trigger"
        aria-expanded={open}
        onClick={() => {
          setOpen((previous) => !previous)
        }}
        className={TRIGGER_CLASS}
      >
        {selected !== undefined ? (
          <>
            <ProviderIcon presetId={selected.id} name={selected.name} />
            <span className="min-w-0 flex-1 truncate">{selected.name}</span>
          </>
        ) : (
          <span className={`min-w-0 flex-1 truncate ${TRIGGER_NONE_CLASS}`}>{t('app.providers.editor.presetNone')}</span>
        )}
        <ChevronDownIcon />
      </button>
      {open ? (
        <div data-part="provider-editor-preset-panel">
          <div className={PANEL_CLASS}>
            <input
              aria-label={t('app.providers.picker.search')}
              placeholder={t('app.providers.picker.search')}
              className={SEARCH_CLASS}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
              }}
            />
            <button
              type="button"
              data-part="provider-editor-preset-none"
              className={NONE_CLASS}
              onClick={() => {
                pick(null)
              }}
            >
              {t('app.providers.editor.presetNone')}
            </button>
            {results.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-part="provider-editor-preset-option"
                data-preset-id={preset.id}
                className={OPTION_CLASS}
                onClick={() => {
                  pick(preset)
                }}
              >
                <ProviderIcon presetId={preset.id} name={preset.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
                    {preset.name}
                  </span>
                  <span className="block truncate text-[length:var(--fs-12)] text-[color:var(--text-2)]">
                    {preset.description}
                  </span>
                </span>
              </button>
            ))}
            {results.length === 0 ? <p className={EMPTY_CLASS}>{t('app.providers.picker.empty')}</p> : null}
          </div>
        </div>
      ) : null}
      {showLinkHint ? (
        <p data-part="provider-editor-preset-hint" className={HINT_CLASS}>
          {t('app.providers.editor.presetHint')}
        </p>
      ) : null}
    </div>
  )
}
