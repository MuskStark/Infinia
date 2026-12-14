import type { StoreEntry } from '@infinia/v2-protocol'

/**
 * The read side of the catalog (specs/store R8): the SemVer comparison, the
 * R8 ordering (packages by downloads desc then id asc, versions newest first
 * within the 20-entry bound), the case-insensitive substring search and the
 * kind filter. Pure functions over verified entries.
 */

export type CatalogKind = 'mcp' | 'skill'

export interface CatalogQuery {
  /** Case-insensitive substring over `id`, `name`, `summary` and `tags`. */
  query?: string | undefined
  /** `mcp` = at least one server, `skill` = at least one skill; absent = unfiltered. */
  kind?: CatalogKind | undefined
}

function segmentOf(versions: string[], index: number): number {
  const value = versions[index]
  const parsed = value === undefined ? Number.NaN : Number.parseInt(value, 10)
  return Number.isNaN(parsed) ? 0 : parsed
}

/** Three-segment numeric SemVer comparison (R8/R11); negative when `a` sorts before `b`. */
export function comparePackageVersions(a: string, b: string): number {
  const left = a.split('.')
  const right = b.split('.')
  for (let index = 0; index < 3; index += 1) {
    const order = segmentOf(left, index) - segmentOf(right, index)
    if (order !== 0) return order < 0 ? -1 : 1
  }
  return 0
}

/** The R8 view of one entry: `versions` newest first (at most 20, R8's bound). */
export function sortedCatalogEntry(entry: StoreEntry): StoreEntry {
  return {
    ...entry,
    versions: [...entry.versions].sort((a, b) => comparePackageVersions(b.version, a.version)).slice(0, 20),
  }
}

/** R8 package order: `downloads` descending, ties broken by `id` ascending. */
export function sortEntries(entries: StoreEntry[]): StoreEntry[] {
  return entries
    .map(sortedCatalogEntry)
    .sort((a, b) => b.downloads - a.downloads || (a.id < b.id ? -1 : 1))
}

/** The route filters: kind first, then the substring over the four text fields. */
export function filterEntries(entries: StoreEntry[], query: CatalogQuery | undefined): StoreEntry[] {
  let result = entries
  if (query?.kind === 'mcp') result = result.filter((entry) => entry.latest.servers > 0)
  if (query?.kind === 'skill') result = result.filter((entry) => entry.latest.skills > 0)
  const needle = query?.query?.toLowerCase()
  if (needle !== undefined && needle !== '') {
    result = result.filter(
      (entry) =>
        entry.id.includes(needle) ||
        entry.name.toLowerCase().includes(needle) ||
        entry.summary.toLowerCase().includes(needle) ||
        entry.tags.some((tag) => tag.includes(needle)),
    )
  }
  return sortEntries(result)
}
