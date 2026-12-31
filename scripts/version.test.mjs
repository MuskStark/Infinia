/**
 * Tests for scripts/lib/version.mjs (pre-release card, 2026-12-14).
 *
 * Pins the tag/version grammar: `vX.Y.Z` stable, `vX.Y.Z-preview.N`
 * developer preview, everything else rejected with a clear English message —
 * plus the derived strings the release pipeline renders (the preview banner,
 * the GitHub Release title, the CHANGELOG heading) and the SemVer precedence
 * compare the update feed relies on.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  changelogHeading,
  compareVersions,
  parseTag,
  parseVersion,
  previewBanner,
  releaseTitle,
  VersionFormatError,
} from './lib/version.mjs';

// --- parseVersion ----------------------------------------------------------------

test('parseVersion accepts stable, preview and alpha versions', () => {
  assert.deepEqual(parseVersion('0.1.0'), { version: '0.1.0', major: 0, minor: 1, patch: 0, channel: null, preview: null });
  assert.deepEqual(parseVersion('0.1.0-preview.1'), { version: '0.1.0-preview.1', major: 0, minor: 1, patch: 0, channel: 'preview', preview: 1 });
  assert.deepEqual(parseVersion('2.10.3-preview.12'), { version: '2.10.3-preview.12', major: 2, minor: 10, patch: 3, channel: 'preview', preview: 12 });
  assert.deepEqual(parseVersion('0.2.0-alpha.1'), { version: '0.2.0-alpha.1', major: 0, minor: 2, patch: 0, channel: 'alpha', preview: 1 });
});

test('parseVersion rejects everything outside the grammar with an English message', () => {
  for (const bad of ['1.2', 'v1.2.3', '1.2.3.4', '1.2.3-rc.1', '1.2.3-beta', '1.2.3-preview', '1.2.3-preview.x', '1.2.3+build.1', 'latest', '', '01.2.3', '1.02.3', '1.2.3-preview.01', '1.2.3-alpha', '1.2.3-alpha.x', '1.2.3-alpha.01', '1.2.3-beta.1']) {
    assert.throws(() => parseVersion(bad), VersionFormatError, `expected ${JSON.stringify(bad)} to be rejected`);
  }
  assert.throws(() => parseVersion('1.2.3-rc.1'), /expected X\.Y\.Z, X\.Y\.Z-preview\.N .* or X\.Y\.Z-alpha\.N/);
  assert.throws(() => parseVersion('01.2.3'), /leading zero/);
});

// --- parseTag ----------------------------------------------------------------------

test('parseTag strips the leading v and keeps the numbers', () => {
  assert.deepEqual(parseTag('v0.1.0'), { tag: 'v0.1.0', version: '0.1.0', major: 0, minor: 1, patch: 0, channel: null, preview: null });
  assert.deepEqual(parseTag('v0.1.0-preview.1'), {
    tag: 'v0.1.0-preview.1',
    version: '0.1.0-preview.1',
    major: 0,
    minor: 1,
    patch: 0,
    channel: 'preview',
    preview: 1,
  });
  assert.deepEqual(parseTag('v0.2.0-alpha.1'), {
    tag: 'v0.2.0-alpha.1',
    version: '0.2.0-alpha.1',
    major: 0,
    minor: 2,
    patch: 0,
    channel: 'alpha',
    preview: 1,
  });
  assert.throws(() => parseTag('0.1.0'), /start with "v"/);
  assert.throws(() => parseTag('v1.2.3-rc.1'), VersionFormatError);
});

// --- derived strings ----------------------------------------------------------------

test('previewBanner is the fixed English line the preview body starts with', () => {
  assert.equal(
    previewBanner(1),
    'This is Developer Preview 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.',
  );
  assert.equal(previewBanner(2).startsWith('This is Developer Preview 2 —'), true);
  assert.equal(
    previewBanner(1, 'alpha'),
    'This is Alpha 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.',
  );
});

test('releaseTitle marks previews and leaves stable plain', () => {
  assert.equal(releaseTitle('v0.1.0-preview.1'), 'Infinia v0.1.0-preview.1 — Developer Preview 1');
  assert.equal(releaseTitle('v0.1.0'), 'Infinia v0.1.0');
  assert.equal(releaseTitle('v0.2.0-alpha.1'), 'Infinia v0.2.0-alpha.1 — Alpha 1');
  assert.throws(() => releaseTitle('infinia-1.0'), VersionFormatError);
});

test('releaseTitle appends a named edition and ignores blank or foreign entries', () => {
  const editions = { '0.1.0-alpha.3': 'New Year Edition', '0.1.0-alpha.4': '  ', 7: 'x' };
  assert.equal(releaseTitle('v0.1.0-alpha.3', editions), 'Infinia v0.1.0-alpha.3 — Alpha 3 · New Year Edition');
  assert.equal(releaseTitle('v0.1.0-alpha.3', { '0.1.0-alpha.4': 'New Year Edition' }), 'Infinia v0.1.0-alpha.3 — Alpha 3');
  assert.equal(releaseTitle('v0.1.0-alpha.4', editions), 'Infinia v0.1.0-alpha.4 — Alpha 4');
  assert.equal(releaseTitle('v0.1.0-alpha.3', undefined), 'Infinia v0.1.0-alpha.3 — Alpha 3');
});

test('changelogHeading appends the Developer Preview marker only for previews', () => {
  assert.equal(changelogHeading('0.1.0-preview.1', '2026-12-14'), '## 0.1.0-preview.1 (2026-12-14) — Developer Preview 1');
  assert.equal(changelogHeading('0.1.0', '2026-12-14'), '## 0.1.0 (2026-12-14)');
});

test('changelogHeading names the alpha channel like previews', () => {
  assert.equal(changelogHeading('0.2.0-alpha.1', '2026-12-21'), '## 0.2.0-alpha.1 (2026-12-21) — Alpha 1');
  assert.equal(compareVersions('0.2.0-alpha.1', '0.2.0'), -1);
  assert.equal(compareVersions('0.1.0-preview.2', '0.2.0-alpha.1'), -1);
});

// --- compareVersions (SemVer precedence incl. prerelease) ---------------------------

test('compareVersions orders prereleases below their release and numerically', () => {
  assert.equal(compareVersions('0.1.0-preview.1', '0.1.0'), -1);
  assert.equal(compareVersions('0.1.0', '0.1.0-preview.1'), 1);
  assert.equal(compareVersions('0.1.0-preview.1', '0.1.0-preview.2'), -1);
  assert.equal(compareVersions('0.1.0-preview.2', '0.1.0-preview.10'), -1, 'preview numbers compare numerically, not lexically');
  assert.equal(compareVersions('0.1.0-preview.10', '0.1.0-preview.9'), 1);
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
});

test('compareVersions follows SemVer 11 for mixed prerelease identifiers', () => {
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-alpha.1'), -1, 'a longer identifier list wins');
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.beta'), -1, 'numeric below alphanumeric');
  assert.equal(compareVersions('1.0.0-alpha.beta', '1.0.0-beta'), -1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.11'), -1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1);
});

test('compareVersions sinks unparseable input below any real version', () => {
  assert.equal(compareVersions('latest', '0.0.1'), -1);
  assert.equal(compareVersions('0.0.1', ''), 1);
  assert.equal(compareVersions('', ''), 0);
});
