/**
 * Tests for the release-asset mapping of the deploy kit (pre-release card,
 * 2026-12-14): the download-directory version strips the tag's leading `v`
 * (prerelease tags included), and a developer preview's installer assets map
 * onto the site's platform list under /downloads/<version>/ exactly like a
 * stable release's do (specs/website R32's flat-name rule; the site release
 * list「接口」).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { platformOf, releasesDocument } from './lib/deploy-lib.mjs';
import { versionOfTag } from './lib/deploy-commands.mjs';

const ORIGIN = 'https://www.infinia.fyi';

test('versionOfTag strips the leading v from stable and preview tags', () => {
  assert.equal(versionOfTag('v0.1.0'), '0.1.0');
  assert.equal(versionOfTag('v0.1.0-preview.1'), '0.1.0-preview.1');
  assert.equal(versionOfTag('v10.20.30-preview.12'), '10.20.30-preview.12');
  assert.equal(versionOfTag('0.1.0'), '0.1.0');
});

test('a developer preview release maps onto the site platforms under /downloads/<version>/', () => {
  const document = releasesDocument(
    {
      version: versionOfTag('v0.1.0-preview.1'),
      // The installer filenames as GitHub renames them (spaces to dots); the
      // releases.json / SHA256SUMS.txt update metadata never maps (see below).
      assets: [
        'Infinia-0.1.0-preview.1-universal-mac.zip',
        'Infinia-0.1.0-preview.1.dmg',
        'Infinia.Setup.0.1.0-preview.1.exe',
        'Infinia-0.1.0-preview.1.AppImage',
      ],
    },
    ORIGIN,
  );
  assert.deepEqual(document.unservable, []);
  assert.deepEqual(document.assets, {
    // universal → arm64 per the filename pattern (specs/website R32 table);
    // the plain .dmg lands on macos-x64
    'macos-arm64': `${ORIGIN}/downloads/0.1.0-preview.1/Infinia-0.1.0-preview.1-universal-mac.zip`,
    'macos-x64': `${ORIGIN}/downloads/0.1.0-preview.1/Infinia-0.1.0-preview.1.dmg`,
    'windows-x64': `${ORIGIN}/downloads/0.1.0-preview.1/Infinia.Setup.0.1.0-preview.1.exe`,
    'linux-x64': `${ORIGIN}/downloads/0.1.0-preview.1/Infinia-0.1.0-preview.1.AppImage`,
  });
});

test('a universal macOS build is offered to Intel Macs as well (first release, 2026-12-14)', () => {
  // The release ships ONE universal dmg and ONE universal zip; without this
  // rule the site listed "macOS · Intel" with nothing to download.
  const document = releasesDocument(
    {
      version: '0.1.0-preview.1',
      assets: ['Infinia-0.1.0-preview.1-universal.dmg', 'Infinia-0.1.0-preview.1-universal-mac.zip', 'Infinia.Setup.0.1.0-preview.1.exe'],
    },
    ORIGIN,
  );
  assert.equal(document.assets['macos-arm64'], `${ORIGIN}/downloads/0.1.0-preview.1/Infinia-0.1.0-preview.1-universal.dmg`);
  assert.equal(document.assets['macos-x64'], `${ORIGIN}/downloads/0.1.0-preview.1/Infinia-0.1.0-preview.1-universal.dmg`);
  // An Intel-specific installer still wins over the universal one.
  const split = releasesDocument(
    { version: '0.2.0', assets: ['Infinia-0.2.0-universal.dmg', 'Infinia-0.2.0-x64.dmg'] },
    ORIGIN,
  );
  assert.equal(split.assets['macos-x64'], `${ORIGIN}/downloads/0.2.0/Infinia-0.2.0-x64.dmg`);
  assert.equal(split.assets['macos-arm64'], `${ORIGIN}/downloads/0.2.0/Infinia-0.2.0-universal.dmg`);
});

test('update-metadata asset names never map to a platform, in previews too', () => {
  assert.equal(platformOf('releases.json'), null);
  assert.equal(platformOf('SHA256SUMS.txt'), null);
  assert.equal(platformOf('Infinia-0.1.0-preview.1-universal-mac.zip'), 'macos-arm64');
});
