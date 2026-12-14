import { useEffect, useState } from 'react'
import { PackageSearch, Search } from 'lucide-react'

import { StoreEntryListSchema, type Category, type StoreEntry } from '@infinia/v2-protocol'

import { useI18n } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { Link, useDocumentTitle } from '../../lib/router.js'
import { useRemote } from '../../lib/useRemote.js'
import { Button, Notice, Pill, Skeleton } from '../../components/ui.js'
import { CATEGORY_LABEL_KEYS, isPaidOf, StoreIcon, StoreMetaLine, STORE_CATEGORIES } from './store-shared.js'

/*
 * The store directory (specs/website R15, example E12): a left-aligned
 * title, one row with the debounced search box and the fixed category
 * pills, then the card grid. Data comes from the public catalog route,
 * which answers plain entries without the signed envelope (specs/store
 * R25).
 */

/** How long the search input waits after the last keystroke before a request. */
const SEARCH_DEBOUNCE_MS = 250

/** The URL of the catalog route, carrying only the parameters that are set. */
function catalogUrl(query: string, category: Category | null): string {
  const params = new URLSearchParams()
  if (query !== '') params.set('query', query)
  if (category !== null) params.set('category', category)
  const search = params.toString()
  return search === '' ? '/api/v1/store/packages' : `/api/v1/store/packages?${search}`
}

function CardSkeletons() {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} data-part="store-skeleton-card" className="rounded-2xl border border-[color:var(--border)] p-4">
          <Skeleton className="h-10 w-10 rounded-xl" />
          <Skeleton className="mt-3 h-5 w-2/3" />
          <Skeleton className="mt-2 h-4 w-full" />
          <Skeleton className="mt-3 h-4 w-1/2" />
        </div>
      ))}
    </div>
  )
}

/** `/store` (specs/website R15): the public catalog with search and categories. */
export function StoreDirectoryPage() {
  const { t, language } = useI18n()
  useDocumentTitle(t('page.title.store'))
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category | null>(null)

  // The request reads the debounced value only, so keystrokes never fire calls.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [input])

  const remote = useRemote<StoreEntry[]>(async () => {
    const parsed = StoreEntryListSchema.safeParse(await api.get(catalogUrl(query, category)))
    if (!parsed.success) throw new Error('invalid store entry list')
    return parsed.data.items
  }, [query, category])

  return (
    <div className="site-container pt-[72px]">
      <div className="pb-6 pt-10">
        <h1 className="text-[40px] font-bold leading-none text-[color:var(--text)]">{t('page.title.store')}</h1>
        <p className="mt-3 text-base text-[color:var(--text-2)]">{t('store.subtitle')}</p>
      </div>

      <div className="flex flex-col gap-3 pb-6 md:flex-row md:items-center">
        <div className="relative w-full shrink-0 md:w-[320px]">
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--text-3)]" />
          <input
            type="search"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={t('store.search.placeholder')}
            aria-label={t('store.search.label')}
            className="h-10 w-full rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)] pl-9 pr-3 text-sm text-[color:var(--text)] outline-none transition-colors placeholder:text-[color:var(--text-3)] focus:border-[color:var(--accent)] focus:ring-2 focus:ring-[color:var(--accent-soft)]"
          />
        </div>
        <div className="flex min-w-0 gap-1 overflow-x-auto">
          <Pill active={category === null} onClick={() => setCategory(null)}>
            {t('store.category.all')}
          </Pill>
          {STORE_CATEGORIES.map((value) => (
            <Pill key={value} active={category === value} onClick={() => setCategory(value)}>
              {t(CATEGORY_LABEL_KEYS[value])}
            </Pill>
          ))}
        </div>
      </div>

      {remote.status === 'loading' && remote.data === null ? (
        <CardSkeletons />
      ) : remote.status === 'failed' ? (
        <Notice kind="error" action={<Button onClick={remote.retry}>{t('store.error.retry')}</Button>}>
          {t(errorKeyOf(remote.error))}
        </Notice>
      ) : remote.data !== null && remote.data.length === 0 ? (
        <div data-part="store-empty" className="flex flex-col items-center py-20 text-center">
          <PackageSearch size={40} aria-hidden className="text-[color:var(--text-3)]" />
          <p className="mt-4 text-base font-semibold text-[color:var(--text)]">{t('store.empty.title')}</p>
          <p className="mt-1 text-sm text-[color:var(--text-2)]">{t('store.empty.description')}</p>
        </div>
      ) : remote.data !== null ? (
        <div className="grid grid-cols-1 gap-4 pb-16 md:grid-cols-2 lg:grid-cols-3">
          {remote.data.map((entry) => (
            <Link
              key={entry.id}
              to={`/store/${entry.id}`}
              data-part="store-card"
              className="block rounded-2xl border border-[color:var(--border)] p-4 transition-colors hover:bg-[color:var(--bg-subtle)]"
            >
              <StoreIcon emoji={entry.iconEmoji} size={40} className="bg-[color:var(--bg-subtle)]" />
              <p className="mt-3 flex items-center gap-2 text-[15px] font-semibold text-[color:var(--text)]">
                {entry.name}
                {isPaidOf(entry) ? (
                  <span
                    data-part="store-card-paid"
                    className="rounded-full bg-[color:var(--bg-muted)] px-2 py-[1px] text-xs font-medium text-[color:var(--text-2)]"
                  >
                    {t('store.card.paid')}
                  </span>
                ) : null}
              </p>
              <p className="mt-1 line-clamp-2 text-[13px] leading-[1.5] text-[color:var(--text-2)]">{entry.summary}</p>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-xs text-[color:var(--text-3)]">
                  <StoreMetaLine entry={entry} language={language} />
                </span>
                <span className="shrink-0 text-[13px] font-medium text-[color:var(--accent)]">{t('store.card.view')}</span>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <CardSkeletons />
      )}
    </div>
  )
}
