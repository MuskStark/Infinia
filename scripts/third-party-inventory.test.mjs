/**
 * Tests for scripts/third-party-inventory.mjs (node --test).
 * Fixtures are built in a temporary directory: a Yarn Berry lockfile plus the
 * package.json each entry resolves to, then the script is spawned against them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { incompatibleReason } from './third-party-inventory.mjs';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), 'third-party-inventory.mjs');

const METADATA = '__metadata:\n  version: 10\n  cacheKey: 10c0\n';

const ENTRY = (key, version, resolution) =>
  `\n"${key}":\n  version: ${version}\n  resolution: "${resolution}"\n  languageName: node\n  linkType: hard\n`;

function writeFixture(dir, lockText, packages) {
  writeFileSync(join(dir, 'yarn.lock'), lockText);
  for (const [name, version, licence] of packages) {
    mkdirSync(join(dir, 'node_modules', name), { recursive: true });
    writeFileSync(
      join(dir, 'node_modules', name, 'package.json'),
      JSON.stringify({ name, version, license: licence }),
    );
  }
}

function runScript(fixtureDir) {
  return spawnSync(process.execPath, [scriptPath, '--lockfile', join(fixtureDir, 'yarn.lock'), '--root', fixtureDir], { encoding: 'utf8' });
}

test('mixed fixture: 3 compatible + 1 UNLICENSED -> exit 1, report splits the sections', () => {
  const dir = mkdtempSync(join(tmpdir(), 'invent-mixed-'));
  try {
    writeFixture(
      dir,
      METADATA
        + ENTRY('alpha@npm:^1.0.0', '1.0.0', 'alpha@npm:1.0.0')
        + ENTRY('beta@npm:^2, beta@npm:2.0.0', '2.0.0', 'beta@npm:2.0.0')
        + ENTRY('gamma@npm:^0.3.0', '0.3.0', 'gamma@npm:0.3.0')
        + ENTRY('delta@npm:4.5.6', '4.5.6', 'delta@npm:4.5.6'),
      [
        ['alpha', '1.0.0', 'MIT'],
        ['beta', '2.0.0', 'ISC'],
        ['gamma', '0.3.0', '(MIT OR Apache-2.0)'],
        ['delta', '4.5.6', 'UNLICENSED'],
      ],
    );

    const run = runScript(dir);
    assert.equal(run.status, 1, `expected exit 1, stderr: ${run.stderr}`);

    const report = readFileSync(join(dir, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    for (const name of ['alpha', 'beta', 'gamma', 'delta']) assert.ok(report.includes(`| ${name} |`), `missing row for ${name}`);
    assert.ok(report.includes('| alpha | 1.0.0 | MIT |'));
    assert.ok(report.includes('| gamma | 0.3.0 | (MIT OR Apache-2.0) |'));
    assert.ok(report.includes('4 third-party packages: 3 compatible, 1 incompatible or missing'));
    const incompatibleSection = report.slice(report.indexOf('## Incompatible or missing licences'));
    assert.ok(incompatibleSection.includes('| delta | 4.5.6 | UNLICENSED |'));
    assert.ok(!incompatibleSection.includes('| alpha |'));

    assert.ok(run.stderr.includes('delta@4.5.6'), 'stderr must list the incompatible entry');
    assert.ok(!run.stderr.includes('alpha@1.0.0'), 'stderr must not list compatible entries');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('all-compatible fixture -> exit 0, incompatible section empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'invent-clean-'));
  try {
    writeFixture(
      dir,
      METADATA + ENTRY('alpha@npm:^1.0.0', '1.0.0', 'alpha@npm:1.0.0'),
      [['alpha', '1.0.0', 'MIT']],
    );

    const run = runScript(dir);
    assert.equal(run.status, 0, `expected exit 0, stderr: ${run.stderr}`);

    const report = readFileSync(join(dir, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    assert.ok(report.includes('1 third-party packages: 1 compatible, 0 incompatible or missing'));
    assert.ok(report.includes('None.'));
    assert.ok(!run.stderr.trim());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SPDX evaluation: OR is any-of, AND is all-of, WITH is rejected', () => {
  assert.equal(incompatibleReason('MIT'), null);
  assert.equal(incompatibleReason('(GPL-3.0 OR MIT)'), null, 'one compatible OR operand suffices');
  assert.ok(incompatibleReason('MIT AND CC-BY-4.0'), 'every AND operand must be compatible');
  assert.ok(incompatibleReason('GPL-2.0-only'), 'GPL-2.0-only is not on the list');
  assert.ok(incompatibleReason('Apache-2.0 WITH LLVM-exception'), 'WITH exceptions are rejected');
  assert.equal(incompatibleReason('BlueOak-1.0.0'), null);
});
