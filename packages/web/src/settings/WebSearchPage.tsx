// Web search settings page (specs/web/SPEC.md R33 as revised by R149
// 〔2026-12-13 补 · 代码审查〕; specs/settings R34): the 联网搜索 section's
// real page. The provider is a SearXNG instance (open source, no API key):
// the page edits the `client.webSearch = {baseUrl, enabled}` settings keys
// (S-14 R4 wholesale client merge via patchClientKeys, same discipline as
// the other client-group pages). The composition root injects the search-web
// endpoint from the persisted document at boot, so a NEW baseUrl applies on
// the next start — the page says so; the 启用 toggle applies live (the
// adapter route reads the settings per request). No in-page heading (R87).
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../chat/session/api.js'
import { ContentColumn } from '../app/ContentColumn.js'
import { SettingsRow } from './controls.js'
import { CLIENT_KEYS, patchClientKeys } from './clientSettings.js'
import { useClientPreferences } from './queries.js'

const INPUT_CLASS =
  'h-8 w-full min-w-0 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-2 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const SWITCH_CLASS =
  'h-5 w-9 cursor-pointer rounded-full border-0 p-0 transition-colors disabled:cursor-not-allowed disabled:opacity-50'

export function WebSearchPage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  // Bare previews (route-table tests) mount without an ApiProvider — the
  // client-group pages use the optional seam; without it the page renders
  // the unset form (the queries stay disabled, the draft is the defaults).
  const api = useOptionalApi()
  const prefs = useClientPreferences(api)
  const saved = prefs.data?.webSearch ?? null
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? '')
  const [enabled, setEnabled] = useState(saved?.enabled ?? true)

  // The settings fetch landing replaces the draft with the stored values
  // (the page may mount before the query resolves).
  useEffect(() => {
    if (saved !== null) {
      setBaseUrl(saved.baseUrl)
      setEnabled(saved.enabled)
    }
  }, [saved])

  const saveBaseUrl = async (): Promise<void> => {
    if (api === null) return
    const trimmed = baseUrl.trim()
    if (trimmed === '' || !/^https?:\/\//.test(trimmed)) return
    try {
      await patchClientKeys(api, { [CLIENT_KEYS.webSearch]: { baseUrl: trimmed, enabled } })
      toast.success(t('app.settings.webSearch.saved'))
    } catch {
      toast.error(t('app.settings.webSearch.saveFailed'))
    }
  }

  const toggleEnabled = async (next: boolean): Promise<void> => {
    if (api === null) return
    const previous = enabled
    setEnabled(next)
    // The toggle carries the STORED base URL — the draft may be empty or
    // mid-edit, and clobbering the saved provider would silently unconfigure
    // web search.
    try {
      await patchClientKeys(api, {
        [CLIENT_KEYS.webSearch]: { baseUrl: saved?.baseUrl ?? baseUrl.trim(), enabled: next },
      })
    } catch {
      setEnabled(previous)
      toast.error(t('app.settings.webSearch.saveFailed'))
    }
  }

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column.
    <ContentColumn data-part="settings-column" data-page="settings-websearch" width="form">
      <div
        data-part="websearch-card"
        className="rounded-[var(--r-lg)] border-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)] p-4"
      >
        <p data-part="websearch-description" className="m-0 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
          {t('app.settings.webSearch.description')}
        </p>
        <div className="mt-3">
          <SettingsRow label={t('app.settings.webSearch.baseUrl')}>
            <input
              data-part="websearch-base-url"
              aria-label={t('app.settings.webSearch.baseUrl')}
              className={INPUT_CLASS}
              placeholder={t('app.settings.webSearch.baseUrlPlaceholder')}
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value)
              }}
              onBlur={() => {
                void saveBaseUrl()
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void saveBaseUrl()
              }}
            />
          </SettingsRow>
          <SettingsRow label={t('app.settings.webSearch.enabled')}>
            <button
              type="button"
              role="switch"
              data-part="websearch-enabled"
              aria-checked={enabled}
              aria-label={t('app.settings.webSearch.enabled')}
              className={SWITCH_CLASS}
              style={{ background: enabled ? 'var(--accent)' : 'var(--bg-muted)' }}
              onClick={() => {
                void toggleEnabled(!enabled)
              }}
            />
          </SettingsRow>
        </div>
        <p data-part="websearch-restart-hint" className="mb-0 mt-3 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.settings.webSearch.restartHint')}
        </p>
      </div>
    </ContentColumn>
  )
}
