// check-file-size.test.mjs — tests for the R0.4 file-size gate.
// Fixtures are self-made in temporary directories; no real product code is used.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countLines, parseArgs, UsageError } from './check-file-size.mjs';

const SCRIPT = fileURLToPath(new URL('./check-file-size.mjs', import.meta.url));

/** Create a temp dir and register cleanup on the test. */
function makeTempRoot(t, label) {
  const dir = mkdtempSync(join(tmpdir(), `check-file-size-${label}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** text of `lines` lines; trailing newline only when requested. */
function lineText(lines, { trailingNewline = true } = {}) {
  const body = Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n');
  return trailingNewline ? `${body}\n` : body;
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

test('a 500-line file passes, with or without trailing newline', (t) => {
  const root = makeTempRoot(t, 'pass');
  writeFileSync(join(root, 'exact-with-newline.ts'), lineText(500));
  writeFileSync(join(root, 'exact-without-newline.ts'), lineText(500, { trailingNewline: false }));

  const result = runCli(['--root', root]);
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  assert.match(result.stdout, /ok:/);
});

test('a 501-line file is rejected and listed', (t) => {
  const root = makeTempRoot(t, 'fail');
  const overWithNewline = join(root, 'over-with-newline.ts');
  const overWithoutNewline = join(root, 'over-without-newline.ts');
  writeFileSync(overWithNewline, lineText(501));
  writeFileSync(overWithoutNewline, lineText(501, { trailingNewline: false }));

  const result = runCli(['--root', root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, new RegExp(`${overWithNewline}: 501 lines`));
  assert.match(result.stdout, new RegExp(`${overWithoutNewline}: 501 lines`));
});

test('over-limit files under dist/ and node_modules/ are ignored', (t) => {
  const root = makeTempRoot(t, 'skip');
  mkdirSync(join(root, 'dist', 'deep'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(root, 'dist', 'deep', 'huge.ts'), lineText(600));
  writeFileSync(join(root, 'node_modules', 'pkg', 'huge.json'), lineText(600));
  writeFileSync(join(root, 'fine.css'), lineText(10));

  const result = runCli(['--root', root]);
  assert.equal(result.status, 0, `stdout: ${result.stdout} stderr: ${result.stderr}`);
  assert.match(result.stdout, /ok: 1 file\(s\)/);
});

test('a nonexistent root exits 2 with one error line', (t) => {
  const root = makeTempRoot(t, 'missing');
  const absent = join(root, 'nope');

  const result = runCli(['--root', absent]);
  assert.equal(result.status, 2);
  const errorLines = result.stderr.split('\n').filter((line) => line.startsWith('error:'));
  assert.deepEqual(errorLines, [`error: root does not exist: ${absent}`]);
});

test('no --root exits 2 and prints usage', () => {
  const result = runCli([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /error: at least one --root is required/);
  assert.match(result.stderr, /usage: node scripts\/check-file-size\.mjs/);
});

test('--limit overrides the default', (t) => {
  const root = makeTempRoot(t, 'limit');
  writeFileSync(join(root, 'medium.ts'), lineText(20));

  const passing = runCli(['--root', root, '--limit', '20']);
  assert.equal(passing.status, 0, `stderr: ${passing.stderr}`);

  const failing = runCli(['--root', root, '--limit', '19']);
  assert.equal(failing.status, 1);
  assert.match(failing.stdout, /medium\.ts: 20 lines \(limit 19\)/);
});

test('countLines counts newlines plus an unterminated last line', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('\n'), 1);
  assert.equal(countLines('a'), 1);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\nb'), 2);
  assert.equal(countLines('a\nb\n'), 2);
  assert.equal(countLines('a\r\nb\r\n'), 2);
});

test('parseArgs accepts repeated roots and validates input', () => {
  assert.deepEqual(parseArgs(['--root', 'a', '--root', 'b']), { roots: ['a', 'b'], limit: 500 });
  assert.deepEqual(parseArgs(['--root', 'a', '--limit', '42']), { roots: ['a'], limit: 42 });
  assert.throws(() => parseArgs([]), UsageError);
  assert.throws(() => parseArgs(['--root']), UsageError);
  assert.throws(() => parseArgs(['--limit']), UsageError);
  assert.throws(() => parseArgs(['--limit', '0', '--root', 'a']), UsageError);
  assert.throws(() => parseArgs(['--limit', 'x', '--root', 'a']), UsageError);
  assert.throws(() => parseArgs(['--root', 'a', 'extra']), UsageError);
});
