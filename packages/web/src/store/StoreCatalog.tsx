/*
 * The catalog grid (specs/web R131, E249): six skeleton cards while the
 * snapshot loads, an actionable「打开商店设置」empty state when the cloud is
 * not configured, a coded alert line with 重试 for any other failure without
 * an older snapshot, and otherwise the two-column card grid. Each card is a
 * full-width button (details) beside the action pill (安装 / 更新 / 已安装 /
 * 本地) — installing is permission-sensitive, so the pill carries words where
 * Cherry draws an icon button.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { CatalogPage, InstalledRecord, StoreEntry, UpdateCheck } from '@infinia/v2-protocol'
import type { UseQueryResult } from '@tanstack/react-query'

import { storeErrorCodeOf, storeErrorTextOf } from './errors.js'
import { PuzzleIcon } from './icons.js'
import { actionOf, formatCount, isPaid, type StoreCardAction } from './model.js'

const SKELETON_CLASS =
  'h-20 rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-subtle)] animate-pulse'

/** The action pill's two tonings: accent for installable, muted for settled. */
const PILL_BASE_CLASS = 'h-7 shrink-0 rounded-full px-3 text-xs font-medium transition-colors'
const PILL_ACTIVE_CLASS =
  'cursor-pointer bg-[color:var(--accent)] text-[color:var(--text-on-accent)] hover:opacity-90 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const PILL_SETTLED_CLASS = 'cursor-not-allowed bg-[color:var(--bg-subtle)] text-[color:var(--text-3)]'

const RETRY_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** 骨架卡 — exactly six while the catalog loads (E249). */
function SkeletonGrid(): ReactNode {
  return (
    <div
      data-part="store-grid-loading"
      aria-hidden="true"
      className="grid grid-cols-1 gap-x-4 gap-y-2 @[720px]:grid-cols-2"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} data-part="store-skeleton" className={SKELETON_CLASS} />
      ))}
    </div>
  )
}

/** 失败且没有旧数据 — a coded alert line plus 重试 (E249's failure step). */
function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }): ReactNode {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12">
      <p role="alert" data-part="store-error" className="text-sm text-[color:var(--danger)]">
        {storeErrorTextOf(error, t)}
      </p>
      <button type="button" data-part="store-retry" onClick={onRetry} className={RETRY_CLASS}>
        {t('app.store.error.retry')}
      </button>
    </div>
  )
}

/** 云未配置 — the actionable first screen (card R10): sentence + primary button. */
function UnavailableState({ onOpenSettings }: { onOpenSettings: () => void }): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="store-unavailable"
      className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[color:var(--border)] px-6 py-10 text-center"
    >
      <p data-part="store-unavailable-text" className="text-sm text-[color:var(--text-2)]">
        {t('app.store.error.UNPROCESSABLE_CLOUD_UNCONFIGURED')}
      </p>
      <p className="text-xs text-[color:var(--text-3)]">{t('app.store.unavailable.hint')}</p>
      <button
        type="button"
        data-part="store-unavailable-settings"
        onClick={onOpenSettings}
        className="inline-flex h-8 cursor-pointer items-center rounded-lg bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        {t('app.store.unavailable.openSettings')}
      </button>
    </div>
  )
}

interface StoreCardProps {
  entry: StoreEntry
  installed: readonly InstalledRecord[]
  updates: readonly UpdateCheck[]
  language: string
  onOpen: (entry: StoreEntry) => void
  onAction: (entry: StoreEntry, action: StoreCardAction) => void
}

function StoreCard({ entry, installed, updates, language, onOpen, onAction }: StoreCardProps): ReactNode {
  const { t } = useTranslation()
  const action = actionOf(entry, installed, updates)
  // Paid reservation (specs/store R26/R27 〔2026-12-13 补 · 付费预留〕): a paid
  // entry never offers an Install / Update pill that cannot succeed — the
  // pill names the price state instead and opens the detail for the honest
  // explanation; an installed paid package stays factual (已安装).
  const paidPending = isPaid(entry) && (action === 'install' || action === 'update')
  const label =
    paidPending
      ? t('app.store.action.paid')
      : action === 'install'
        ? t('app.store.action.install')
        : action === 'update'
          ? t('app.store.action.update')
          : action === 'installed'
            ? t('app.store.action.installed')
            : t('app.store.action.local')
  return (
    <div
      data-part="store-card"
      data-package-id={entry.id}
      className="flex h-full min-w-0 items-center gap-2 rounded-2xl border border-[color:var(--border)] pr-3 transition-colors hover:bg-[color:var(--bg-muted)]"
    >
      <button
        type="button"
        data-part="store-card-open"
        onClick={() => onOpen(entry)}
        className="flex min-h-20 min-w-0 flex-1 cursor-pointer items-center justify-start gap-3 rounded-2xl p-3 text-left hover:bg-transparent focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--bg-subtle)] text-[20px] [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-[color:var(--text-3)]"
        >
          {entry.iconEmoji ?? <PuzzleIcon />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-[color:var(--text)]">{entry.name}</span>
          <span className="mt-0.5 block line-clamp-2 text-xs text-[color:var(--text-2)]">{entry.summary}</span>
          <span className="mt-1 block truncate text-xs text-[color:var(--text-3)]">
            {t('app.store.card.meta', {
              publisher: entry.publisher.name,
              version: entry.latest.version,
              downloads: formatCount(entry.downloads, language),
            })}
          </span>
        </span>
      </button>
      <button
        type="button"
        data-part="store-card-action"
        data-paid={paidPending ? 'true' : undefined}
        disabled={paidPending || action === 'installed' || action === 'local'}
        onClick={() => onAction(entry, action)}
        className={`${PILL_BASE_CLASS} ${
          !paidPending && (action === 'install' || action === 'update') ? PILL_ACTIVE_CLASS : PILL_SETTLED_CLASS
        }`}
      >
        {label}
      </button>
    </div>
  )
}

export interface StoreCatalogProps {
  /** The grid's catalog query (drives the skeleton / error / grid states). */
  catalog: UseQueryResult<CatalogPage, Error>
  /** Entries already filtered by the category rail (client-side, E249). */
  entries: readonly StoreEntry[]
  installed: readonly InstalledRecord[]
  updates: readonly UpdateCheck[]
  language: string
  onOpen: (entry: StoreEntry) => void
  onAction: (entry: StoreEntry, action: StoreCardAction) => void
  /** Opens the R136 store settings dialog (the unconfigured-cloud escape). */
  onOpenSettings: () => void
  /** Re-runs the failed catalog read (the 重试 button). */
  onRetry: () => void
}

export function StoreCatalog({
  catalog,
  entries,
  installed,
  updates,
  language,
  onOpen,
  onAction,
  onOpenSettings,
  onRetry,
}: StoreCatalogProps): ReactNode {
  // No snapshot yet: six skeletons on the first load. A failure keeps any
  // older snapshot visible (placeholderData) and only a bare failure —
  // cloud unconfigured, or upstream down without a snapshot — takes over.
  if (catalog.isPending) return <SkeletonGrid />
  if (catalog.isError && catalog.data === undefined) {
    if (storeErrorCodeOf(catalog.error) === 'UNPROCESSABLE_CLOUD_UNCONFIGURED') {
      return <UnavailableState onOpenSettings={onOpenSettings} />
    }
    return <ErrorState error={catalog.error} onRetry={onRetry} />
  }
  return (
    <div data-part="store-grid" className="grid grid-cols-1 gap-x-4 gap-y-2 pb-4 @[720px]:grid-cols-2">
      {entries.map((entry) => (
        <StoreCard
          key={entry.id}
          entry={entry}
          installed={installed}
          updates={updates}
          language={language}
          onOpen={onOpen}
          onAction={onAction}
        />
      ))}
    </div>
  )
}
