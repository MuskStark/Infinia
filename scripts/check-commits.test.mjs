/**
 * Tests for scripts/check-commits.mjs (release card, 2026-12-13).
 *
 * The pure parser (scripts/lib/commits.mjs) is tested directly: valid
 * Conventional Commit headers, the emoji-decorated history form, unknown
 * types, CJK in subject and body, merge skipping. The CLI is tested against
 * a throwaway git repo (same pattern as check-provenance.test.mjs): a
 * conforming range passes, a non-Conventional or CJK commit fails with the
 * sha printed, merge commits are skipped, an empty range passes, and an
 * unresolvable head is a usage error; an unreachable base falls back to the
 * head's commits that no tag reaches.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { containsCjk, parseConventionalHeader, validateCommitMessage } from './lib/commits.mjs';
import { listCommits, main, parseArgs } from './check-commits.mjs';

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-commits.mjs');

function run(scriptArgs, cwd) {
  return spawnSync(process.execPath, [scriptPath, ...scriptArgs], { encoding: 'utf8', cwd });
}

// --- lib: header parsing -----------------------------------------------------

test('plain Conventional Commit header parses', () => {
  assert.deepEqual(parseConventionalHeader('fix(desktop): keep the tray icon in sync'), {
    type: 'fix',
    scope: 'desktop',
    breaking: false,
    subject: 'keep the tray icon in sync',
  });
});

test('breaking bang and empty scope parse', () => {
  assert.equal(parseConventionalHeader('feat!: new session model').breaking, true);
  assert.equal(parseConventionalHeader('chore: bump yarn').scope, '');
});

test('emoji-decorated history header parses', () => {
  const parsed = parseConventionalHeader('✨ feat(desktop,web): updater and packaging');
  assert.equal(parsed?.type, 'feat');
  assert.equal(parsed?.scope, 'desktop,web');
});

test('unknown type, missing colon and empty subject do not parse', () => {
  assert.equal(parseConventionalHeader('⬆️ deps(adapters): sdk 1.32.2'), null);
  assert.equal(parseConventionalHeader('updated the readme'), null);
  assert.equal(parseConventionalHeader('feat:'), null);
});

// --- lib: CJK detection and message validation -------------------------------

test('CJK detection covers Han, kana, hangul and fullwidth punctuation', () => {
  assert.equal(containsCjk('更新'), true);
  assert.equal(containsCjk('チェック'), true);
  assert.equal(containsCjk('한국어'), true);
  assert.equal(containsCjk('：'), true);
  assert.equal(containsCjk('plain english'), false);
});

test('validation passes English Conventional Commits and skips merges', () => {
  assert.equal(validateCommitMessage({ subject: 'feat(web): tools page', body: 'opens MCP Apps', isMerge: false }), null);
  assert.equal(validateCommitMessage({ subject: 'whatever', body: '', isMerge: true }), null);
});

test('validation reports the reason for each rule break', () => {
  assert.match(
    validateCommitMessage({ subject: 'updated stuff', body: '', isMerge: false }) ?? '',
    /not a Conventional Commit/,
  );
  assert.match(validateCommitMessage({ subject: 'fix: 更新配置', body: '', isMerge: false }) ?? '', /subject contains CJK/);
  assert.match(validateCommitMessage({ subject: 'fix: settings', body: '镜像同步', isMerge: false }) ?? '', /body contains CJK/);
});

// --- CLI: arg parsing --------------------------------------------------------

test('parseArgs requires one base..head range', () => {
  assert.deepEqual(parseArgs(['--range', 'a..b']), { range: 'a..b', repo: process.cwd() });
  assert.throws(() => parseArgs([]), /--range is required/);
  assert.throws(() => parseArgs(['--range', 'a']), /base\.\.head/);
  assert.throws(() => parseArgs(['--range', 'a..b', '--range', 'b..c']), /more than once/);
});

// --- CLI: end-to-end on a temp repo -------------------------------------------

/** Creates a temp git repo; `commit` records with `git commit -m` (allow-empty). */
function makeTempRepo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'check-commits-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  git(['init', '-q', '-b', 'main', '.']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['commit', '--allow-empty', '-q', '-m', 'chore: init']);
  return { dir, git, commit(message) { git(['commit', '--allow-empty', '-m', message]); } };
}

test('conforming range passes; merge commits are skipped', (t) => {
  const { dir, git, commit } = makeTempRepo(t);
  commit('feat(web): first feature');
  commit('fix: a fix');
  git(['checkout', '-q', '-b', 'side']);
  commit('chore(side): side work');
  git(['checkout', '-q', 'main']);
  git(['merge', '--no-ff', '-m', "Merge branch 'side'", 'side']);
  const head = git(['rev-parse', 'HEAD']);
  const from = git(['rev-list', '--max-parents=0', 'HEAD']);
  const commits = listCommits(dir, `${from}..${head}`, spawnSyncShim);
  assert.equal(commits.filter((entry) => entry.isMerge).length, 1);
  const ok = run(['--range', `${from}..${head}`, '--repo', dir]);
  assert.equal(ok.status, 0, `expected pass: ${ok.stdout} ${ok.stderr}`);
  assert.match(ok.stdout, /check-commits: OK/);
});

test('non-Conventional and CJK commits fail with sha and reason', (t) => {
  const { dir, commit, git } = makeTempRepo(t);
  commit('feat(web): good commit');
  commit('updated stuff');
  commit('fix: 中文 subject');
  const head = git(['rev-parse', 'HEAD']);
  const base = git(['rev-parse', 'HEAD~3']);
  const result = run(['--range', `${base}..${head}`, '--repo', dir]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /not a Conventional Commit/);
  assert.match(result.stdout, /subject contains CJK characters/);
  assert.match(result.stdout, /check-commits: 2 of 3 commits break the commit-message rule/);
});

test('CJK in the body fails even with a conforming header', (t) => {
  const { dir, commit, git } = makeTempRepo(t);
  commit('fix: good header\n\n中文 body');
  const head = git(['rev-parse', 'HEAD']);
  const base = git(['rev-parse', 'HEAD~1']);
  const result = run(['--range', `${base}..${head}`, '--repo', dir]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /body contains CJK characters/);
});

test('empty range passes with a notice', (t) => {
  const { dir, git } = makeTempRepo(t);
  const head = git(['rev-parse', 'HEAD']);
  const result = run(['--range', `${head}..${head}`, '--repo', dir]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /nothing to check/);
});

test('a force-pushed head whose pushed-before base is unreachable checks the commits no tag reaches', (t) => {
  // A snapshot re-push replaces main's history: github.event.before names a
  // commit that no longer exists, so `before..after` cannot be resolved.
  // The gate then checks what the push actually added — the head's commits
  // that no tag reaches (the release workflow's own tag range is unaffected).
  const { dir, git } = makeTempRepo(t);
  git(['tag', 'v0.1.0']);
  git(['checkout', '-q', '--orphan', 'snapshot']);
  git(['commit', '--allow-empty', '-q', '-m', 'release: 0.1.0-alpha.3']);
  const head = git(['rev-parse', 'HEAD']);
  const unreachable = '0123456789abcdef0123456789abcdef01234567';
  const ok = run(['--range', `${unreachable}..${head}`, '--repo', dir]);
  assert.equal(ok.status, 0, `expected pass: ${ok.stdout} ${ok.stderr}`);
  assert.match(ok.stdout, /check-commits: OK \(1 commits\)/);
  git(['commit', '--allow-empty', '-q', '-m', 'updated stuff']);
  const bad = git(['rev-parse', 'HEAD']);
  const failed = run(['--range', `${unreachable}..${bad}`, '--repo', dir]);
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /not a Conventional Commit/);
  assert.match(failed.stdout, /1 of 2 commits/);
});

test('an unresolvable head is a usage error (exit 2)', (t) => {
  // An unknown BASE falls back to the head's untagged commits (see the
  // force-push test); a head that does not exist can mean nothing.
  const result = run(['--range', 'no-such-base..no-such-head', '--repo', makeTempRepo(t).dir]);
  assert.equal(result.status, 2);
});

test('main() in-process: OK line for a clean range', (t) => {
  const { dir, commit, git } = makeTempRepo(t);
  commit('feat: in-process pass');
  const head = git(['rev-parse', 'HEAD']);
  const base = git(['rev-parse', 'HEAD~1']);
  const out = [];
  const code = main(['--range', `${base}..${head}`, '--repo', dir], spawnSyncShim, { write: (s) => out.push(s) }, {
    write: (s) => out.push(s),
  });
  assert.equal(code, 0);
  assert.match(out.join(''), /check-commits: OK \(1 commits\)/);
});

/** A `run(file, args)` shim backed by spawnSync (matches the runner signature). */
function spawnSyncShim(file, args) {
  return spawnSync(file, args, { encoding: 'utf8' });
}
