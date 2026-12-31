// version.mjs — the release tag/version grammar (pre-release card, 2026-12-14).
// The project's tags are `v<major>.<minor>.<patch>` for stable releases and
// `v<major>.<minor>.<patch>-preview.<n>` for developer previews and
// `v<major>.<minor>.<patch>-alpha.<n>` for alphas (both SemVer prereleases,
// so `0.2.0-alpha.1 < 0.2.0` in every version comparison; added 2026-12-21
// for the first alpha). The
// same grammar in untagged form applies to the `version` field of
// packages/desktop/package.json: a release tag must equal it without the
// leading `v`, and bumping it is the release commit's job (deploy/README.md).
//
// Everything in the release pipeline that touches versions goes through this
// module: scripts/check-release-version.mjs (the release workflow's notes
// job), scripts/changelog.mjs (headings and the preview banner) and
// scripts/build-update-feed.mjs (feed version validation). Pure functions
// only — no I/O — so each caller unit-tests the grammar directly.

/** The one grammar this repository's versions follow. */
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-(preview|alpha)\.(\d+))?$/;

/** Thrown for any input outside the grammar; the message is English. */
export class VersionFormatError extends Error {}

/**
 * Parses `X.Y.Z`, `X.Y.Z-preview.N` or `X.Y.Z-alpha.N`. Returns
 * `{ version, major, minor, patch, channel, preview }` — `channel` is
 * `'preview'`, `'alpha'` or `null` on a stable version, and `preview` is the
 * prerelease NUMBER of either channel (the historical field name every
 * caller already reads as "the prerelease number"; `null` when stable).
 * Anything else (other SemVer prerelease identifiers, build metadata, `v`
 * prefixes, leading zeros, non-numbers) throws with a clear English message.
 */
export function parseVersion(input) {
  const text = String(input);
  const match = VERSION_PATTERN.exec(text);
  if (match === null) {
    throw new VersionFormatError(
      `invalid version ${JSON.stringify(text)}: expected X.Y.Z, X.Y.Z-preview.N (the developer preview number) or X.Y.Z-alpha.N (the alpha number), nothing else`,
    );
  }
  const [, major, minor, patch, channel, preview] = match;
  for (const [label, digits] of [
    ['major', major],
    ['minor', minor],
    ['patch', patch],
    ['preview number', preview],
  ]) {
    if (digits !== undefined && digits.length > 1 && digits.startsWith('0')) {
      throw new VersionFormatError(`invalid version ${JSON.stringify(text)}: the ${label} must not carry a leading zero`);
    }
  }
  return {
    version: text,
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    channel: channel === undefined ? null : channel,
    preview: preview === undefined ? null : Number(preview),
  };
}

/**
 * Parses a release tag: `v` + a version per `parseVersion`. Returns
 * `{ tag, version, major, minor, patch, channel, preview }`; throws on anything else.
 */
export function parseTag(tag) {
  const text = String(tag);
  if (!text.startsWith('v')) {
    throw new VersionFormatError(`invalid tag ${JSON.stringify(text)}: release tags start with "v" (e.g. v1.2.3, v1.2.3-preview.1, v0.2.0-alpha.1)`);
  }
  const parsed = parseVersion(text.slice(1));
  return { tag: text, ...parsed };
}

/** How a prerelease channel is named in titles, banners and headings. */
const CHANNEL_NAMES = { preview: 'Developer Preview', alpha: 'Alpha' };

/** The label of a parsed version's prerelease, e.g. `Developer Preview 2` or `Alpha 1`; `null` when stable. */
export function prereleaseLabel(parsed) {
  if (parsed.channel === null || parsed.preview === null) return null;
  return `${CHANNEL_NAMES[parsed.channel]} ${String(parsed.preview)}`;
}

/** The fixed English banner every prerelease body starts with. */
export function previewBanner(previewNumber, channel = 'preview') {
  const name = CHANNEL_NAMES[channel];
  if (name === undefined) throw new VersionFormatError(`unknown prerelease channel ${JSON.stringify(channel)}`);
  return `This is ${name} ${String(previewNumber)} — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.`;
}

/**
 * The release title: `Infinia v0.1.0-preview.1 — Developer Preview 1`,
 * `Infinia v0.2.0-alpha.1 — Alpha 1`, or `Infinia v0.1.0`. `editions` is an
 * optional `{ "<version>": "<edition name>" }` map (the release workflow
 * reads `release-notes/editions.json`); a version it names gets the edition
 * appended, e.g. `Infinia v0.1.0-alpha.3 — Alpha 3 · New Year Edition`.
 */
export function releaseTitle(tag, editions) {
  const parsed = parseTag(tag);
  const label = prereleaseLabel(parsed);
  const title = label === null ? `Infinia ${parsed.tag}` : `Infinia ${parsed.tag} — ${label}`;
  const edition = editions?.[parsed.version];
  return typeof edition === 'string' && edition.trim() !== '' ? `${title} · ${edition.trim()}` : title;
}

/** The CHANGELOG.md heading for a version on `date` (YYYY-MM-DD). */
export function changelogHeading(version, date) {
  const parsed = parseVersion(version);
  const label = prereleaseLabel(parsed);
  return label === null ? `## ${parsed.version} (${date})` : `## ${parsed.version} (${date}) — ${label}`;
}

/**
 * SemVer precedence compare (positive when `a` > `b`), over the full grammar
 * the updater feed may one day carry: numeric major/minor/patch, then a
 * dot-separated prerelease per SemVer §11 (numeric identifiers numerically,
 * alphanumeric ASCII-lexically, numeric below alphanumeric, a longer
 * identifier list wins when the shared prefix is equal, and any prerelease
 * sorts BEFORE the same X.Y.Z without one). Inputs may be our `preview.N`
 * forms or any other SemVer prerelease; an unparseable input compares lower
 * than any parseable one (two unparseable compare as raw strings), so a junk
 * feed entry can never win the "highest version" sort.
 */
export function compareVersions(a, b) {
  const left = parseLoose(a);
  const right = parseLoose(b);
  if (left === null || right === null) {
    // A parseable version always outranks an unparseable one; two
    // unparseable compare as raw strings so sorts stay deterministic.
    if (left !== null) return 1;
    if (right !== null) return -1;
    const la = String(a);
    const lb = String(b);
    return la < lb ? -1 : la > lb ? 1 : 0;
  }
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

/** Loose SemVer shape used by `compareVersions`; `null` when unparseable. */
function parseLoose(input) {
  const match = /^(\d+)\.?(\d+)?\.?(\d+)?(?:-([0-9A-Za-z.-]+))?$/.exec(String(input));
  if (match === null) return null;
  const [, major, minor, patch, prerelease] = match;
  return {
    major: Number(major ?? 0),
    minor: Number(minor ?? 0),
    patch: Number(patch ?? 0),
    prerelease: prerelease === undefined ? null : prerelease.split('.'),
  };
}

/** SemVer §11 prerelease precedence; a prerelease sorts before none. */
function comparePrerelease(left, right) {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const a = left[i];
    const b = right[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const numericA = /^\d+$/.test(a);
    const numericB = /^\d+$/.test(b);
    if (numericA && numericB) {
      if (a !== b) return Number(a) < Number(b) ? -1 : 1;
    } else if (numericA) {
      return -1;
    } else if (numericB) {
      return 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}
