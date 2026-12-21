/**
 * Tests for scripts/check-release-version.mjs (pre-release card, 2026-12-14).
 *
 * Pins the workflow gate: --tag/--version grammar validation, the
 * --package equality check (tag without the v equals the package version —
 * mismatching is exactly how the notes job must fail), and the --json line
 * the publish job renders titles from.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { main, parseArgs, run } from './check-release-version.mjs';

function makePackageFile(t, version) {
  const dir = mkdtempSync(path.join(tmpdir(), 'crv-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'package.json');
  writeFileSync(file, `${JSON.stringify({ name: 'x', version })}\n`);
  return file;
}

test('parseArgs requires exactly one of --tag/--version', () => {
  assert.equal(parseArgs(['--tag', 'v0.1.0']).tag, 'v0.1.0');
  assert.equal(parseArgs(['--version', '0.1.0', '--json']).json, true);
  assert.throws(() => parseArgs([]), /exactly one/);
  assert.throws(() => parseArgs(['--tag', 'v0.1.0', '--version', '0.1.0']), /exactly one/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
  assert.throws(() => parseArgs(['--tag']), /requires an argument/);
});

test('run validates the grammar through the shared parser', () => {
  assert.equal(run({ tag: 'v0.1.0-preview.1', version: null, pkg: null }).preview, 1);
  assert.equal(run({ tag: null, version: '1.2.3', pkg: null }).preview, null);
  assert.throws(() => run({ tag: 'v1.2.3-rc.1', version: null, pkg: null }), /X\.Y\.Z-preview\.N/);
  assert.throws(() => run({ tag: 'release-1', version: null, pkg: null }), /start with "v"/);
});

test('run enforces tag == package version for --package', (t) => {
  const matching = makePackageFile(t, '0.1.0-preview.1');
  assert.equal(run({ tag: 'v0.1.0-preview.1', version: null, pkg: matching }).version, '0.1.0-preview.1');
  const other = makePackageFile(t, '0.1.0');
  assert.throws(() => run({ tag: 'v0.1.0-preview.1', version: null, pkg: other }), /!= .*bump the package version/);
  assert.throws(() => run({ tag: null, version: '0.1.0', pkg: other }), /--tag only/);
});

test('main prints the kind and the --json line', () => {
  const out = [];
  const write = (s) => out.push(s);
  assert.equal(main(['--tag', 'v0.1.0-preview.1'], { write }, { write }), 0);
  assert.match(out.join(''), /a developer preview 1 \(version 0\.1\.0-preview\.1\)/);
  out.length = 0;
  assert.equal(main(['--tag', 'v0.1.0', '--json'], { write }, { write }), 0);
  assert.deepEqual(JSON.parse(out.join('')), { tag: 'v0.1.0', version: '0.1.0', channel: null, preview: null });
  out.length = 0;
  assert.equal(main(['--tag', 'v0.2.0-alpha.1'], { write }, { write }), 0);
  assert.match(out.join(''), /an alpha 1 \(version 0\.2\.0-alpha\.1\)/);
});

test('main exits 2 on a mismatched package version', (t) => {
  const pkg = makePackageFile(t, '9.9.9');
  const errs = [];
  const code = main(['--tag', 'v0.1.0', '--package', pkg], { write: () => {} }, { write: (s) => errs.push(s) });
  assert.equal(code, 2);
  assert.match(errs.join(''), /!=/);
});
