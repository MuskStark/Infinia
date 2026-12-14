/**
 * Tests for scripts/check-provenance.mjs (plan card R0.1).
 *
 * Card-mandated cases: a clean file passes, a file with the old package extension
 * fails, a file with the old product name fails — each asserting exit code and output.
 * Extra cases pin the scope behaviour: directory-prefix and exact-file exemptions,
 * the yarn.lock skip and the binary-extension skip.
 *
 * Each test builds a throwaway git repo in a temp directory and points the checker at
 * it via --repo; the checker's config always comes from the real scripts/provenance/.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-provenance.mjs');

/** Creates a temp git repo with the given repo-relative files staged. */
function makeTempRepo(t, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'check-provenance-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, content);
  }
  const init = spawnSync('git', ['init', '-q', dir], { encoding: 'utf8' });
  assert.equal(init.status, 0, `git init failed: ${init.stderr}`);
  const add = spawnSync('git', ['add', '-A'], { cwd: dir, encoding: 'utf8' });
  assert.equal(add.status, 0, `git add failed: ${add.stderr}`);
  return dir;
}

function runChecker(repoDir) {
  return spawnSync(process.execPath, [scriptPath, '--repo', repoDir], { encoding: 'utf8' });
}

test('clean file passes with exit code 0', (t) => {
  const dir = makeTempRepo(t, {
    'src/clean.ts': "const greeting = 'hello';\nexport default greeting;\n",
  });
  const result = runChecker(dir);
  assert.equal(result.status, 0, `expected clean pass, got ${result.status}: ${result.stdout} ${result.stderr}`);
  assert.ok(result.stdout.includes('check-provenance: OK'), `stdout missing OK line: ${result.stdout}`);
  assert.doesNotMatch(result.stdout, /^[^\s:]+:\d+: /m, 'clean run must list no hit lines');
});

test('old package extension fails and output points at the file', (t) => {
  const dir = makeTempRepo(t, {
    'src/plugin.ts': "const manifest = 'sample.fyp';\n",
  });
  const result = runChecker(dir);
  assert.equal(result.status, 1);
  assert.ok(result.stdout.includes('src/plugin.ts:1: \\.fyp\\b'), `hit line missing: ${result.stdout}`);
});

test('old product name in any casing fails and output points at the file', (t) => {
  const dir = makeTempRepo(t, {
    'docs/notes.md': 'FengYu was the previous product name.\n',
  });
  const result = runChecker(dir);
  assert.equal(result.status, 1);
  assert.ok(result.stdout.includes('docs/notes.md:1: fengyu'), `hit line missing: ${result.stdout}`);
});

test('directory-prefix exempt roots are skipped', (t) => {
  const dir = makeTempRepo(t, {
    'scripts/provenance/notes.md': 'FENGYU_TOKEN=legacy\nold product: fengyu\n',
    'src/current.ts': "const greeting = 'hi';\n",
  });
  const result = runChecker(dir);
  assert.equal(result.status, 0, `exempt dir must not fail: ${result.stdout} ${result.stderr}`);
});

test('exact-file exempt roots are skipped', (t) => {
  const dir = makeTempRepo(t, {
    'scripts/check-provenance.mjs': 'fengyu release/4.1\n',
    'src/current.ts': "const greeting = 'hi';\n",
  });
  const result = runChecker(dir);
  assert.equal(result.status, 0, `exempt file must not fail: ${result.stdout} ${result.stderr}`);
});

test('yarn.lock is skipped', (t) => {
  const dir = makeTempRepo(t, {
    'yarn.lock': 'fengyu-legacy@^4:\n\n"resolved" https://example.invalid\n',
    'src/current.ts': "const greeting = 'hi';\n",
  });
  const result = runChecker(dir);
  assert.equal(result.status, 0, `yarn.lock must be skipped: ${result.stdout} ${result.stderr}`);
});

test('binary extension is skipped', (t) => {
  const dir = makeTempRepo(t, {
    'assets/logo.png': 'not really a png, but the extension decides\nfengyu\n',
    'src/current.ts': "const greeting = 'hi';\n",
  });
  const result = runChecker(dir);
  assert.equal(result.status, 0, `binary extension must be skipped: ${result.stdout} ${result.stderr}`);
});
