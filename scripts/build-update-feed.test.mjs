/**
 * Tests for scripts/build-update-feed.mjs (release card, 2026-12-13).
 *
 * Pins the exact Squirrel.Mac `releases.json` shape the desktop updater
 * reads (specs/desktop「更新源文件」 + the 2026-12-13 unsigned marker): the
 * top-level currentRelease, the updateTo fields, the infinia.fyi download
 * URL and `signed: false`. Also pins the sha256sum line format, the semver
 * check on --version and the usage errors.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { main, parseArgs, releasesJson, sha256Line } from './build-update-feed.mjs';

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-update-feed.mjs');

test('releasesJson matches the Squirrel.Mac feed the app reads', () => {
  const feed = releasesJson({
    version: '1.2.3',
    name: 'Infinia-1.2.3-universal-mac.zip',
    notes: 'Features and fixes.',
    baseUrl: 'https://www.infinia.fyi/downloads',
    pubDate: '2026-12-13T00:00:00.000Z',
  });
  const parsed = JSON.parse(feed);
  assert.equal(parsed.currentRelease, '1.2.3');
  const entry = parsed.releases[0];
  assert.equal(entry.version, '1.2.3');
  assert.equal(entry.updateTo.version, '1.2.3');
  assert.equal(entry.updateTo.pub_date, '2026-12-13T00:00:00.000Z');
  assert.equal(entry.updateTo.url, 'https://www.infinia.fyi/downloads/1.2.3/Infinia-1.2.3-universal-mac.zip');
  assert.equal(entry.updateTo.notes, 'Features and fixes.');
  assert.equal(entry.updateTo.signed, false);
});

test('releasesJson tolerates a trailing slash on the base URL', () => {
  const parsed = JSON.parse(releasesJson({ version: '0.1.0', name: 'a.zip', notes: '', baseUrl: 'https://x.y/downloads/', pubDate: 'p' }));
  assert.equal(parsed.releases[0].updateTo.url, 'https://x.y/downloads/0.1.0/a.zip');
});

test('sha256Line uses the standard "<digest>  <basename>" format', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'feed-test-'));
  const file = path.join(dir, 'Infinia-1.0.0.AppImage');
  writeFileSync(file, 'payload bytes\n');
  const line = sha256Line(file);
  assert.match(line, /^[0-9a-f]{64}  Infinia-1\.0\.0\.AppImage$/);
  rmSync(dir, { recursive: true, force: true });
});

test('parseArgs validates semver and required flags', () => {
  const parsed = parseArgs(['macos', '--version', '1.2.3', '--zip', 'a.zip', '--notes-file', 'n.md', '--base-url', 'https://x', '--out', 'd']);
  assert.equal(parsed.options.name, 'a.zip');
  assert.throws(() => parseArgs(['macos', '--version', 'latest', '--zip', 'z', '--notes-file', 'n', '--base-url', 'b', '--out', 'o']), /invalid version/);
  assert.throws(() => parseArgs(['macos', '--version', '1.2.3']), /requires/);
  assert.throws(() => parseArgs(['sums']), /at least one --file/);
  assert.throws(() => parseArgs(['bogus']), /unknown mode/);
});

test('a developer preview version feeds through into currentRelease and the download URL', () => {
  const parsed = JSON.parse(
    releasesJson({
      version: '0.1.0-preview.1',
      name: 'Infinia-0.1.0-preview.1-universal-mac.zip',
      notes: 'Preview notes.',
      baseUrl: 'https://www.infinia.fyi/downloads',
      pubDate: '2026-12-14T00:00:00.000Z',
    }),
  );
  assert.equal(parsed.currentRelease, '0.1.0-preview.1');
  assert.equal(parsed.releases[0].updateTo.url, 'https://www.infinia.fyi/downloads/0.1.0-preview.1/Infinia-0.1.0-preview.1-universal-mac.zip');
});

test('parseArgs accepts the preview grammar and rejects other prerelease identifiers', () => {
  const parsed = parseArgs(['macos', '--version', '0.1.0-preview.1', '--zip', 'a.zip', '--notes-file', 'n.md', '--base-url', 'https://x', '--out', 'd']);
  assert.equal(parsed.options.version, '0.1.0-preview.1');
  assert.throws(() => parseArgs(['macos', '--version', '1.2.3-rc.1', '--zip', 'z', '--notes-file', 'n', '--base-url', 'b', '--out', 'o']), /X\.Y\.Z-preview\.N/);
});

test('main macos mode writes releases.json into --out', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'feed-main-'));
  const notes = path.join(dir, 'notes.md');
  writeFileSync(notes, 'The notes body.\n');
  const out = path.join(dir, 'feed');
  const code = main(
    ['macos', '--version', '2.0.0', '--zip', 'Infinia-2.0.0-universal-mac.zip', '--notes-file', notes, '--base-url', 'https://www.infinia.fyi/downloads', '--out', out],
    process.stdout,
    process.stderr,
  );
  assert.equal(code, 0);
  const parsed = JSON.parse(readFileSync(path.join(out, 'releases.json'), 'utf8'));
  assert.equal(parsed.currentRelease, '2.0.0');
  assert.equal(parsed.releases[0].updateTo.signed, false);
  rmSync(dir, { recursive: true, force: true });
});

test('main sums mode writes SHA256SUMS lines', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'feed-sums-'));
  const a = path.join(dir, 'a.zip');
  const b = path.join(dir, 'b.exe');
  writeFileSync(a, 'aaa\n');
  writeFileSync(b, 'bbb\n');
  const out = path.join(dir, 'SHA256SUMS.txt');
  const code = main(['sums', '--file', a, '--file', b, '--out', out], process.stdout, process.stderr);
  assert.equal(code, 0);
  const text = readFileSync(out, 'utf8').trim().split('\n');
  assert.equal(text.length, 2);
  assert.match(text[0], /^[0-9a-f]{64}  a\.zip$/);
  assert.match(text[1], /^[0-9a-f]{64}  b\.exe$/);
  rmSync(dir, { recursive: true, force: true });
});

test('main returns 2 on usage errors and missing files', () => {
  const errs = [];
  const code = main(['macos'], { write: () => {} }, { write: (s) => errs.push(s) });
  assert.equal(code, 2);
  assert.match(errs.join(''), /usage/);
  const code2 = main(['macos', '--version', '1.0.0', '--zip', 'z', '--notes-file', '/nonexistent/notes.md', '--base-url', 'https://x', '--out', '/nonexistent-dir/out'], { write: () => {} }, { write: () => {} });
  assert.equal(code2, 2);
});
