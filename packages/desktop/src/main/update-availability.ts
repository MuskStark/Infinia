import type { UpdateStatus } from '@infinia/v2-protocol'

// Manual update availability (specs/desktop〔2026-12-13 补 · 发布卡〕): the
// honest path for a macOS build that cannot auto-install (an unsigned build,
// or a feed entry marked `signed: false`). Instead of starting a Squirrel.Mac
// cycle it cannot finish, the shell fetches the same static feed the
// autoUpdater would read (Squirrel.Mac's `releases.json`), compares versions
// and projects the desktop-only `available` state — the version, the release
// notes and the artifact URL for a manual download button. No download, no
// install, no state the UI cannot honestly act on.
//
// Versions compare with full SemVer precedence incl. prereleases (〔2026-12-14
// 补 · 预发布版本〕): a `0.1.0-preview.1` build is offered `0.1.0-preview.2`
// and `0.1.0`; a stable `0.1.0` build is never offered a prerelease such as
// `0.1.1-preview.1` (see `isNewerVersion`).

/** The Squirrel.Mac `releases.json` document (specs/desktop「更新源文件」). */
export interface ReleasesFeedDoc {
  currentRelease?: unknown
  releases?: unknown
}

interface FeedReleaseEntry {
  version?: unknown
  updateTo?: unknown
}

/** The update target parsed out of one feed entry. */
export interface FeedUpdateTarget {
  version: string
  url: string | null
  notes: string | null
  /** `signed: false` marks an unsigned artifact (the release feed writes it). */
  signed: boolean
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Parses a `releases.json` document. `target` is the entry for
 * `currentRelease` (falling back to the highest version when the field is
 * absent or unmatched); `null` when the document names no usable update.
 */
export function parseReleasesFeed(raw: string): { currentRelease: string | null; target: FeedUpdateTarget | null } {
  let doc: ReleasesFeedDoc
  try {
    doc = JSON.parse(raw) as ReleasesFeedDoc
  } catch {
    throw new Error('update feed is not valid JSON')
  }
  const currentRelease = asNonEmptyString(doc.currentRelease)
  if (!Array.isArray(doc.releases)) return { currentRelease, target: null }
  const entries = doc.releases.filter(
    (entry): entry is FeedReleaseEntry => typeof entry === 'object' && entry !== null,
  )
  const chosen =
    (currentRelease !== null
      ? entries.find((entry) => asNonEmptyString(entry.version) === currentRelease)
      : undefined) ??
    [...entries].sort((a, b) => versionCompare(asNonEmptyString(b.version) ?? '', asNonEmptyString(a.version) ?? ''))[0]
  if (chosen === undefined) return { currentRelease, target: null }
  const version = asNonEmptyString(chosen.version)
  if (version === null) return { currentRelease, target: null }
  const updateTo = typeof chosen.updateTo === 'object' && chosen.updateTo !== null ? chosen.updateTo : {}
  const record = updateTo as Record<string, unknown>
  return {
    currentRelease,
    target: {
      version,
      url: asNonEmptyString(record.url),
      notes: asNonEmptyString(record.notes),
      signed: record.signed !== false,
    },
  }
}

/** One parsed SemVer version: `X.Y.Z` with an optional prerelease identifier list. */
interface ParsedVersion {
  major: number
  minor: number
  patch: number
  /** Dot-separated prerelease identifiers, or `null` on a stable version. */
  prerelease: readonly string[] | null
}

const VERSION_PATTERN = /^(\d+)\.?(\d+)?\.?(\d+)?(?:-([0-9A-Za-z.-]+))?$/

/** Parses loose SemVer; `null` when the string is not even that. */
function parseVersion(version: string): ParsedVersion | null {
  const match = VERSION_PATTERN.exec(version)
  if (match === null) return null
  const [, major, minor, patch, prerelease] = match
  return {
    major: Number(major ?? 0),
    minor: Number(minor ?? 0),
    patch: Number(patch ?? 0),
    prerelease: prerelease === undefined ? null : prerelease.split('.'),
  }
}

/** True when the version carries a prerelease identifier (`X.Y.Z-preview.N` and kin). */
export function isPrereleaseVersion(version: string): boolean {
  const parsed = parseVersion(version)
  return parsed !== null && parsed.prerelease !== null
}

/**
 * SemVer precedence compare (positive when `a` > `b`, normalized to -1/0/1):
 * numeric major/minor/patch, then the prerelease per SemVer §11 — numeric
 * identifiers numerically, alphanumeric ASCII-lexically, numeric below
 * alphanumeric, a longer identifier list wins on a shared prefix, and any
 * prerelease sorts BEFORE the same X.Y.Z without one (so
 * `0.1.0-preview.1 < 0.1.0-preview.2 < 0.1.0`). An unparseable input ranks
 * below every parseable version (two unparseable compare as raw strings), so
 * a junk feed entry can never win the highest-version fallback.
 */
export function versionCompare(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) {
    if (left !== null) return 1
    if (right !== null) return -1
    return a < b ? -1 : a > b ? 1 : 0
  }
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  const l = left.prerelease
  const r = right.prerelease
  if (l === null && r === null) return 0
  if (l === null) return 1
  if (r === null) return -1
  const length = Math.max(l.length, r.length)
  for (let i = 0; i < length; i++) {
    const x = l[i]
    const y = r[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const numericX = /^\d+$/.test(x)
    const numericY = /^\d+$/.test(y)
    if (numericX && numericY) {
      if (x !== y) return Number(x) < Number(y) ? -1 : 1
    } else if (numericX) {
      return -1
    } else if (numericY) {
      return 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

/**
 * True when the feed's `candidate` should be OFFERED over the running
 * `current` (specs/desktop〔2026-12-14 补 · 预发布版本〕): `candidate` is
 * strictly newer by SemVer precedence, AND a prerelease candidate is offered
 * only to a build that already runs a prerelease. A stable `0.1.0` user is
 * never pulled onto `0.1.1-preview.1`; a `0.1.0-preview.1` user is offered
 * `0.1.0-preview.2` and `0.1.0`.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  if (versionCompare(candidate, current) <= 0) return false
  return !isPrereleaseVersion(candidate) || isPrereleaseVersion(current)
}

export interface ManualUpdateAvailabilityDeps {
  /** The resolved feed URL (the `releases.json` itself, Squirrel.Mac serverType json). */
  feedUrl: string
  /** The running version. */
  currentVersion: string
  /** Injectable text fetch (tests); the global `fetch` by default. */
  fetchText?: (url: string) => Promise<string>
}

/** The seam the `UpdateMonitor` drives in the no-auto-install mode. */
export interface ManualUpdateAvailability {
  check(): Promise<UpdateStatus>
}

/**
 * Builds the availability checker. Every projection keeps `currentVersion`;
 * a newer feed target projects `available` (with `latestVersion`, `notes`
 * and `downloadUrl` when the feed carries them), an equal-or-older feed
 * projects `idle`, and any fetch/parse failure projects `failed` — the old
 * version keeps running either way.
 */
export function createManualUpdateAvailability(deps: ManualUpdateAvailabilityDeps): ManualUpdateAvailability {
  const fetchText = deps.fetchText ?? ((url: string) => fetch(url).then(async (response) => {
    if (!response.ok) throw new Error(`update feed request failed (${String(response.status)})`)
    return response.text()
  }))
  return {
    async check(): Promise<UpdateStatus> {
      let raw: string
      try {
        raw = await fetchText(deps.feedUrl)
        const { target } = parseReleasesFeed(raw)
        if (target === null || !isNewerVersion(target.version, deps.currentVersion)) {
          return { currentVersion: deps.currentVersion, status: 'idle' }
        }
        return {
          currentVersion: deps.currentVersion,
          status: 'available',
          latestVersion: target.version,
          ...(target.notes === null ? {} : { notes: target.notes }),
          ...(target.url === null ? {} : { downloadUrl: target.url }),
        }
      } catch {
        return { currentVersion: deps.currentVersion, status: 'failed' }
      }
    },
  }
}
