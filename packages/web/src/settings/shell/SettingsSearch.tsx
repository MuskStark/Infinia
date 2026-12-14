/*
 * Settings search (card U1, specs/web/SPEC.md R73): a compact port of Cherry
 * Studio's settingsSearch (AGPL-3.0; see third_party/port-manifest.json).
 * The nav header's search icon swaps this field in place of the 「设置」
 * heading; typing filters the settings nav index (every section, with its
 * group caption and its English label as a cross-language alias), Enter or a
 * click jumps to the section and collapses back to the icon. Cherry's
 * per-control anchors, results-page route and pinyin matching are out of
 * scope (R73): our pages have no anchor ids yet, so the index is per section.
 */
import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18next from 'i18next'

import { SETTINGS_GROUPS, type SettingsSectionDef } from '../sections.js'

interface SearchEntry {
  section: SettingsSectionDef
  title: string
  group: string
  /** English label (and group) as cross-language aliases; '' when unavailable. */
  alias: string
}

interface SearchResult {
  entry: SearchEntry
  score: number
}

const SCORE_EXACT = 900
const SCORE_PREFIX = 850
const SCORE_SUBSTRING = 800
const SCORE_ALIAS_EXACT = 300
const SCORE_ALIAS_PREFIX = 250
const SCORE_ALIAS_SUBSTRING = 200
const MAX_RESULTS = 8

/** The en text for an i18n key, or '' while the en bundle is not loaded. */
function enText(key: string): string {
  const text = i18next.getFixedT('en')(key)
  return text === key ? '' : text
}

/** The searchable index: nav order is the stable tie-break order. */
function buildIndex(t: (key: string) => string): SearchEntry[] {
  const entries: SearchEntry[] = []
  for (const group of SETTINGS_GROUPS) {
    const groupTitle = group.labelKey !== undefined ? t(group.labelKey) : ''
    const groupAlias = group.labelKey !== undefined ? enText(group.labelKey) : ''
    for (const section of group.sections) {
      const title = t(section.labelKey)
      const aliasTitle = enText(section.labelKey)
      entries.push({
        section,
        title,
        group: groupTitle,
        alias: [aliasTitle, groupAlias].filter((value) => value !== '').join(' '),
      })
    }
  }
  return entries
}

/** Case-insensitive exact > prefix > substring match level, or 0 for no hit. */
function matchLevel(haystack: string, needle: string): number {
  const h = haystack.toLowerCase()
  const n = needle.toLowerCase().trim()
  if (n === '') return 0
  if (h === n) return SCORE_EXACT
  if (h.startsWith(n)) return SCORE_PREFIX
  if (h.includes(n)) return SCORE_SUBSTRING
  return 0
}

/** Ranks the index against the query; nav order breaks ties (R73). */
export function rankEntries(query: string, index: readonly SearchEntry[]): SearchResult[] {
  const trimmed = query.trim()
  if (trimmed === '') return []
  const hits: SearchResult[] = []
  index.forEach((entry) => {
    const aliasLevel = matchLevel(entry.alias, trimmed)
    const aliasScore =
      aliasLevel === SCORE_EXACT
        ? SCORE_ALIAS_EXACT
        : aliasLevel === SCORE_PREFIX
          ? SCORE_ALIAS_PREFIX
          : aliasLevel === SCORE_SUBSTRING
            ? SCORE_ALIAS_SUBSTRING
            : 0
    const score = Math.max(
      matchLevel(entry.title, trimmed),
      matchLevel(entry.group, trimmed),
      aliasScore,
    )
    if (score > 0) hits.push({ entry, score })
  })
  return hits.sort((a, b) => b.score - a.score).slice(0, MAX_RESULTS)
}

export interface SettingsSearchProps {
  /** Jumps to the picked section (the caller navigates and collapses). */
  onSelect: (sectionId: string) => void
  /** Collapses back to the quiet header (Esc on an empty box, or blur-empty). */
  onCollapse: () => void
}

export function SettingsSearch({ onSelect, onCollapse }: SettingsSearchProps): ReactNode {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const index = useMemo(() => buildIndex(t), [t])
  const results = useMemo(() => rankEntries(query, index), [query, index])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const jump = (sectionId: string): void => {
    onSelect(sectionId)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => Math.min(current + 1, Math.max(results.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => Math.max(current - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const picked = results[activeIndex] ?? results[0]
      if (picked !== undefined) jump(picked.entry.section.id)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (query !== '') setQuery('')
      else onCollapse()
    }
  }

  return (
    // R128 ① (card R9.4): the expanded field sits in a 40px row matching the
    // 「设置」 header row, so the nav's first row keeps its height. The
    // relative anchor stays: the results listbox hangs off this row.
    <div data-part="settings-search" className="relative flex h-10 shrink-0 items-center px-2.5">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={results.length > 0}
        aria-label={t('app.settings.search.placeholder')}
        data-part="settings-search-input"
        value={query}
        placeholder={t('app.settings.search.placeholder')}
        className="flex h-8 w-full min-w-0 items-center rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        onChange={(event) => {
          setQuery(event.target.value)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (query.trim() === '') onCollapse()
        }}
      />
      {query.trim() !== '' && (
        <div
          data-part="settings-search-results"
          role="listbox"
          aria-label={t('app.settings.search.placeholder')}
          className="absolute top-full right-2.5 left-2.5 z-20 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] p-1 shadow-[var(--shadow-md)]"
        >
          {results.length === 0 ? (
            <p data-part="settings-search-empty" className="px-2 py-1.5 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
              {t('app.settings.search.noResults')}
            </p>
          ) : (
            results.map((result, position) => (
              <button
                key={result.entry.section.id}
                type="button"
                role="option"
                aria-selected={position === activeIndex}
                data-part="settings-search-result"
                data-section={result.entry.section.id}
                className={
                  'flex w-full cursor-pointer items-center gap-1.5 rounded-[var(--r-sm)] border-0 px-2 py-1.5 text-left text-[length:var(--fs-13)] no-underline transition-colors ' +
                  (position === activeIndex ? 'bg-[color:var(--bg-hover)]' : 'hover:bg-[color:var(--bg-muted)]')
                }
                onMouseDown={(event) => {
                  // mousedown beats the input's blur so the jump still runs.
                  event.preventDefault()
                  jump(result.entry.section.id)
                }}
              >
                {result.entry.group !== '' && (
                  <span className="shrink-0 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                    {result.entry.group} ·
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-[color:var(--text)]">{result.entry.title}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
