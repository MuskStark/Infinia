/*
 * Pure model of the in-app store page (specs/web R130–R133, cards R10.22 /
 * R10.23): the card-action state machine over the install ledger and the
 * update check, the fixed category rail with its client-side filter, and the
 * locale number/date formatting the meta lines use. No React, no I/O — the
 * whole file is unit-tested in model.test.ts.
 */
import type { Category, InstalledRecord, StoreEntry, UpdateCheck } from '@infinia/v2-protocol'

/** The four states a catalog card's action pill can show (specs/web R131). */
export type StoreCardAction = 'install' | 'update' | 'installed' | 'local'

/** The aside's nav selections: three catalog filters plus the installed view. */
export type StoreNav = 'all' | 'mcp' | 'skill' | 'installed'

/** The `kind` query parameter a nav selection maps to; `all` filters nothing. */
export function kindOf(nav: StoreNav): 'mcp' | 'skill' | undefined {
  if (nav === 'mcp') return 'mcp'
  if (nav === 'skill') return 'skill'
  return undefined
}

/** Whether an entry's latest version carries at least one MCP server. */
export function hasServers(entry: StoreEntry): boolean {
  return entry.latest.servers > 0
}

/**
 * Paid-access reservation (specs/store R26 〔2026-12-13 补 · 付费预留〕): a
 * catalog entry whose latest version is `paid`. Paid entries are marked in
 * every list and never offered an Install button that cannot succeed —
 * purchases do not exist yet, so the card shows the 付费 pill instead.
 */
export function isPaid(entry: StoreEntry): boolean {
  return entry.access?.mode === 'paid'
}

/** Whether an entry's latest version carries at least one skill. */
export function hasSkills(entry: StoreEntry): boolean {
  return entry.latest.skills > 0
}

/**
 * E249 (specs/web R131): a card's action follows the install ledger and the
 * update check. A locally-installed package is never updatable from the
 * catalog (specs/store R11 — local sources produce no update candidates, and
 * the card must not offer one), an update candidate wins over a plain
 * install, an up-to-date ledger record reads 已安装, everything else offers
 * installation.
 */
export function actionOf(
  entry: StoreEntry,
  installed: readonly InstalledRecord[],
  updateCandidates: readonly UpdateCheck[],
): StoreCardAction {
  const record = installed.find((item) => item.packageId === entry.id)
  if (record !== undefined && record.source === 'local') return 'local'
  if (updateCandidates.some((candidate) => candidate.packageId === entry.id)) return 'update'
  if (record !== undefined) return 'installed'
  return 'install'
}

/** The fixed category rail: 全部 first, then the protocol categories in order. */
export const CATEGORY_KEYS = ['all', 'productivity', 'developer-tools', 'writing', 'data', 'media', 'other'] as const

export type CategoryFilter = (typeof CATEGORY_KEYS)[number]

/** The i18n key suffix of a category filter (`all` → 'all', the rest verbatim). */
export function categoryKeyOf(filter: CategoryFilter): string {
  return filter
}

/**
 * Client-side category filtering (E249: the category never enters the local
 * catalog route's query string). Returns a new array; `all` copies.
 */
export function filterByCategory<T extends { category: Category }>(
  items: readonly T[],
  filter: CategoryFilter,
): T[] {
  if (filter === 'all') return [...items]
  return items.filter((item) => item.category === filter)
}

/**
 * Locale-aware count without grouping. E249 pins「6203 次下载」verbatim —
 * grouped formatting would render 6,203 and break the example, so the digits
 * stay ungrouped while still localizing through Intl.
 */
export function formatCount(value: number, language: string): string {
  return new Intl.NumberFormat(language, { useGrouping: false }).format(value)
}

/** Locale-aware short date for the 更新于 / 安装于 meta lines. */
export function formatDate(iso: string, language: string): string {
  return new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }).format(
    new Date(iso),
  )
}
