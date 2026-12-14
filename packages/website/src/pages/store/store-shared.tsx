import { Puzzle } from 'lucide-react'

import { Categories, type Category, type StoreEntry } from '@infinia/v2-protocol'

import { useI18n, type Language, type Messages } from '../../i18n/index.js'
import { formatDate, formatNumber } from '../../lib/format.js'
import { IconBase } from '../../components/ui.js'

/*
 * Pieces the two store pages share (specs/website R15, R16): the fixed
 * category table of R15, the package icon base with its emoji fallback, and
 * the "publisher · version · downloads" meta line both surfaces show.
 */

/** The i18n key of each store category, in the fixed pill order of R15. */
export const CATEGORY_LABEL_KEYS: Record<Category, keyof Messages> = {
  productivity: 'store.category.productivity',
  'developer-tools': 'store.category.developer-tools',
  writing: 'store.category.writing',
  data: 'store.category.data',
  media: 'store.category.media',
  other: 'store.category.other',
}

/** `Categories` of the protocol, in the order the pills show them. */
export const STORE_CATEGORIES: readonly Category[] = Categories

/**
 * Paid-access reservation (specs/store R26 〔2026-12-13 补 · 付费预留〕): the
 * latest version's `access` mode on the catalog entry. The website has no
 * install path at all, but a paid package must be visibly marked and must
 * not promise installation (R16's install button becomes the honest state).
 */
export function isPaidOf(entry: StoreEntry): boolean {
  return entry.access?.mode === 'paid'
}

/**
 * The package icon inside an {@link IconBase}: the entry's emoji, or the
 * Puzzle glyph when it has none (R15).
 */
export function StoreIcon({ emoji, size, className = '' }: { emoji: string | null; size: 40 | 64; className?: string }) {
  return (
    <IconBase size={size} className={className}>
      {emoji === null ? <Puzzle size={size === 64 ? 32 : 20} aria-hidden /> : emoji}
    </IconBase>
  )
}

/**
 * "Publisher · vVersion · N downloads", plus "updated <date>" on the detail
 * header (R15 card footer, R16 header line).
 */
export function StoreMetaLine({ entry, language, updated = false }: { entry: StoreEntry; language: Language; updated?: boolean }) {
  const { t } = useI18n()
  const count = formatNumber(entry.downloads, language)
  const downloads = t(entry.downloads === 1 ? 'store.card.downloads_one' : 'store.card.downloads', { count })
  return (
    <>
      <span>{entry.publisher.name}</span>
      {' · '}
      <span>{`v${entry.latest.version}`}</span>
      {' · '}
      <span>{downloads}</span>
      {updated ? (
        <>
          {' · '}
          <span>{t('store.detail.updated', { date: formatDate(entry.latest.publishedAt, language) })}</span>
        </>
      ) : null}
    </>
  )
}
