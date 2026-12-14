/** Three-segment SemVer ordering (specs/cli V6 allows no pre-release tag). */
export function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference < 0 ? -1 : 1
  }
  return 0
}

/** The highest of the versions, or `null` for an empty list. */
export function latestVersion(versions: readonly string[]): string | null {
  let best: string | null = null
  for (const version of versions) {
    if (best === null || compareVersions(version, best) > 0) best = version
  }
  return best
}
