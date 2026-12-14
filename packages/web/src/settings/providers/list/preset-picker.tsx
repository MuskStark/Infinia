// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: adapted from the preset branch
// of upstream `ProviderEditorDrawer.tsx` plus `customProviderCreation.ts` —
// a searchable catalogue list (brand icon + name + description + an 已添加
// marker on presets that already have an instance) whose click selects the
// existing instance or POSTs a new one from the preset defaults (R57).
// Upstream's endpoint-type/logo/name editing steps, duplicate-from-provider
// prefill and drawer chrome were dropped (one click creates or selects),
// search mirrors the R45 keyword discipline over id/name/description, and
// the heroui classes became Infinia tokens.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import { ProviderIcon, useToast } from '@infinia/v2-ui'

import { PROVIDER_PRESETS, type ProviderPreset } from '../presets.js'
import { buildPresetInstancePayload } from './custom.js'
import { splitKeywords } from './search.js'

const FIELD_CLASS =
  'h-8 w-full max-w-[360px] rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_CLASS =
  'mt-1 flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--r-sm)] border-0 px-2.5 py-2 text-left transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const EXISTS_BADGE_CLASS =
  'shrink-0 rounded-[var(--r-sm)] bg-[color:var(--bg-subtle)] px-1.5 py-0.5 text-[length:var(--fs-12)] text-[color:var(--text-2)]'

export interface PresetPickerProps {
  api: Api | null
  /** Existing instances; a preset that has one is selected, not re-created (R57). */
  providers: Provider[]
  /** Called with the created instance; the page writes cache + selection. */
  onCreated(provider: Provider): void
  /** Called with the id of the existing instance to select. */
  onSelected(providerId: string): void
}

/**
 * The 从预置添加 pane (R57, card C2): search box over the catalogue, one
 * row per preset; creation failure only toasts and the picker stays.
 */
export function PresetPicker({ api, providers, onCreated, onSelected }: PresetPickerProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)

  const keywords = splitKeywords(query)
  const results = PROVIDER_PRESETS.filter((preset) => {
    if (keywords.length === 0) return true
    const haystack = `${preset.id} ${preset.name} ${preset.description}`.toLowerCase()
    return keywords.every((keyword) => haystack.includes(keyword))
  })

  const choose = (preset: ProviderPreset): void => {
    const existing = providers.find((provider) => provider.presetId === preset.id)
    if (existing !== undefined) {
      onSelected(existing.id)
      return
    }
    if (api === null || creating) return
    setCreating(true)
    api.providers
      .createProvider(buildPresetInstancePayload(preset))
      .then(onCreated)
      .catch(() => {
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setCreating(false)
      })
  }

  return (
    <div data-part="provider-preset-picker" className="min-w-0 flex-1">
      <h2 className="text-[length:var(--fs-18)] font-semibold text-[color:var(--text)]">
        {t('app.providers.picker.title')}
      </h2>
      <input
        id="provider-preset-search"
        aria-label={t('app.providers.picker.search')}
        placeholder={t('app.providers.picker.search')}
        className={`${FIELD_CLASS} mt-4`}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
        }}
      />
      <div className="mt-2 flex flex-col pb-4">
        {results.map((preset) => {
          const exists = providers.some((provider) => provider.presetId === preset.id)
          return (
            <button
              key={preset.id}
              type="button"
              data-part="preset-row"
              data-preset-id={preset.id}
              disabled={creating}
              onClick={() => {
                choose(preset)
              }}
              className={ROW_CLASS}
            >
              <ProviderIcon presetId={preset.id} name={preset.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">
                  {preset.name}
                </span>
                <span className="block truncate text-[length:var(--fs-12)] text-[color:var(--text-2)]">
                  {preset.description}
                </span>
              </span>
              {exists ? (
                <span data-part="preset-exists" className={EXISTS_BADGE_CLASS}>
                  {t('app.providers.picker.exists')}
                </span>
              ) : null}
            </button>
          )
        })}
        {results.length === 0 ? (
          <p className="px-2.5 py-6 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.providers.picker.empty')}
          </p>
        ) : null}
      </div>
    </div>
  )
}
