/**
 * Tests for scripts/changelog.mjs (release card, 2026-12-13).
 *
 * The grouping and section assembly are tested in-process against commit
 * records; the end-to-end path (git + CHANGELOG.md writing) runs against a
 * throwaway git repo, same pattern as check-commits.test.mjs. Pinned
 * behaviours: section grouping with scopes and short shas, release:/merge
 * dropping, the no-empty-update rule (fails without a notes file, uses the
 * hand-written text when one exists), and --write replacing only the target
 * version's section while leaving every other section untouched.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { applySection, buildSectionFromCommits, groupCommits, main, parseArgs, resolveCompareBase } from './changelog.mjs';

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'changelog.mjs');

/** The spawnSync shim matching main()'s runner signature. */
function run(file, args) {
  return spawnSync(file, args, { encoding: 'utf8' });
}

function makeTempRepo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'changelog-test-'));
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

// --- grouping -----------------------------------------------------------------

const COMMITS = [
  { sha: 'a'.repeat(40), short: 'aaaaaaaa', isMerge: false, subject: 'feat(web): tools page', body: '' },
  { sha: 'b'.repeat(40), short: 'bbbbbbbb', isMerge: false, subject: 'fix(desktop,web): keep the tray in sync', body: '' },
  { sha: 'c'.repeat(40), short: 'cccccccc', isMerge: false, subject: 'docs: usage guide', body: '' },
  { sha: 'd'.repeat(40), short: 'dddddddd', isMerge: false, subject: 'chore(deps): bump', body: '' },
  { sha: 'e'.repeat(40), short: 'eeeeeeee', isMerge: false, subject: 'release: 1.2.3', body: '' },
  { sha: 'f'.repeat(40), short: 'ffffffff', isMerge: true, subject: "Merge branch 'side'", body: '' },
  { sha: '0'.repeat(40), short: '00000000', isMerge: false, subject: 'feat!: new session model', body: '' },
];

test('groups commits by type, keeps scope and short sha, drops release/merges', () => {
  const groups = groupCommits(COMMITS);
  assert.deepEqual(groups.get('feat').entries, ['- web: tools page (aaaaaaaa)', '- new session model (breaking) (00000000)']);
  assert.deepEqual(groups.get('fix').entries, ['- desktop,web: keep the tray in sync (bbbbbbbb)']);
  assert.deepEqual(groups.get('docs').entries, ['- usage guide (cccccccc)']);
  assert.deepEqual(groups.get('internal').entries, ['- deps: bump (dddddddd)']);
  assert.equal(groups.get('other').entries.length, 0);
});

// --- section assembly -----------------------------------------------------------

/** Fake runner: rev-parse answers a fixed short sha, remote answers the origin URL. */
function fakeRun(origin) {
  return (_file, args) => {
    if (args[2] === 'remote') {
      if (origin === null) return { status: 2, stdout: '', stderr: 'No such remote' };
      return { status: 0, stdout: `${origin}\n`, stderr: '' };
    }
    return { status: 0, stdout: '1234567\n', stderr: '' };
  };
}

test('buildSection renders heading, diff link and sections', () => {
  const section = buildSectionFromCommits(COMMITS, {
    repo: '.',
    from: 'aaaa',
    to: 'ffff',
    version: '1.2.3',
    notesFile: null,
    run: fakeRun('https://github.com/acme/widgets.git'),
    readFile: () => '',
  });
  const lines = section.split('\n');
  assert.match(lines[0], /^## 1\.2\.3 \(\d{4}-\d{2}-\d{2}\)$/);
  assert.equal(lines[2], 'https://github.com/acme/widgets/compare/1234567...1234567');
  assert.match(section, /### Features/);
  assert.match(section, /- web: tools page \(aaaaaaaa\)/);
  assert.doesNotMatch(section, /release:/);
});

test('resolveCompareBase normalizes https and ssh origins and rejects others', () => {
  assert.equal(resolveCompareBase('.', fakeRun('https://github.com/acme/widgets.git')), 'https://github.com/acme/widgets');
  assert.equal(resolveCompareBase('.', fakeRun('git@github.com:acme/widgets.git')), 'https://github.com/acme/widgets');
  assert.equal(resolveCompareBase('.', fakeRun('https://gitlab.com/acme/widgets.git')), null);
  assert.equal(resolveCompareBase('.', fakeRun(null)), null);
});

test('buildSection omits the diff link without a github origin', () => {
  const section = buildSectionFromCommits(COMMITS, {
    repo: '.',
    from: 'aaaa',
    to: 'ffff',
    version: '1.2.3',
    notesFile: null,
    run: fakeRun(null),
    readFile: () => '',
  });
  assert.doesNotMatch(section, /compare\//);
  assert.match(section, /### Features/);
});

test('buildSection with no version heading is Unreleased', () => {
  const section = buildSectionFromCommits(COMMITS, {
    repo: '.',
    from: 'aaaa',
    to: 'ffff',
    version: null,
    notesFile: null,
    run: fakeRun('https://github.com/acme/widgets.git'),
    readFile: () => '',
  });
  assert.equal(section.split('\n')[0], '## Unreleased');
});

// --- pre-release versions (2026-12-14 补 · 预发布版本) ---------------------------

test('a preview version gets the Developer Preview heading', () => {
  const section = buildSectionFromCommits(COMMITS, {
    repo: '.',
    from: 'aaaa',
    to: 'ffff',
    version: '0.1.0-preview.1',
    notesFile: null,
    run: fakeRun(null),
    readFile: () => '',
  });
  assert.match(section, /^## 0\.1\.0-preview\.1 \(\d{4}-\d{2}-\d{2}\) — Developer Preview 1\n/);
});

test('a preview body starts with the fixed banner, also when sections exist', () => {
  const section = buildSectionFromCommits(COMMITS, {
    repo: '.',
    from: 'aaaa',
    to: 'ffff',
    version: '0.1.0-preview.1',
    notesFile: null,
    run: fakeRun(null),
    readFile: () => '',
  });
  const lines = section.split('\n');
  assert.equal(lines[0].startsWith('## 0.1.0-preview.1'), true);
  assert.equal(lines[2], 'This is Developer Preview 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.');
  assert.match(section, /### Features/);
});

test('the banner is not duplicated when the hand-written notes already start with it', () => {
  const banner = 'This is Developer Preview 1 — an early, unsupported build for trying Infinia and reporting problems. It is not a stable release.';
  const dir = mkdtempSync(path.join(tmpdir(), 'changelog-banner-'));
  writeFileSync(path.join(dir, 'notes.md'), `${banner}\n\nKnown limitations:\n- unsigned builds.\n`);
  const chore = { sha: '1'.repeat(40), short: '11111111', isMerge: false, subject: 'chore: housekeeping', body: '' };
  const section = buildSectionFromCommits([chore], {
    repo: dir,
    from: 'HEAD',
    to: 'HEAD',
    version: '0.1.0-preview.1',
    notesFile: path.join(dir, 'notes.md'),
    run: () => ({ status: 0, stdout: '1234567\n', stderr: '' }),
    readFile: readFileSync,
  });
  assert.equal(section.split(banner).length, 2, 'the banner appears exactly once');
  assert.match(section, /Known limitations/);
  rmSync(dir, { recursive: true, force: true });
});

test('a stable version keeps the plain heading and carries no banner', () => {
  const section = buildSectionFromCommits(COMMITS, {
    repo: '.',
    from: 'aaaa',
    to: 'ffff',
    version: '0.1.0',
    notesFile: null,
    run: fakeRun(null),
    readFile: () => '',
  });
  assert.doesNotMatch(section, /Developer Preview/);
  assert.match(section, /^## 0\.1\.0 \(\d{4}-\d{2}-\d{2}\)\n/);
});

test('parseArgs rejects versions outside the grammar', () => {
  assert.throws(() => parseArgs(['--from', 'a', '--version', '1.2.3-rc.1']), /X\.Y\.Z-preview\.N/);
  assert.throws(() => parseArgs(['--from', 'a', '--version', 'v1.2.3']), /invalid version/);
  assert.equal(parseArgs(['--from', 'a', '--version', '1.2.3-preview.2']).version, '1.2.3-preview.2');
});


// --- the no-empty-update rule -----------------------------------------------------

test('empty release fails without a notes file (EmptyRelease path)', () => {
  assert.throws(
    () =>
      buildSectionFromCommits([], {
        repo: '.',
        from: 'HEAD',
        to: 'HEAD',
        version: '9.9.9',
        notesFile: null,
        run,
        readFile: readFileSync,
      }),
    /refusing to release an empty update/,
  );
});

test('empty release with --notes-file uses the hand-written text', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'changelog-notes-'));
  const notes = path.join(dir, 'notes.md');
  writeFileSync(notes, 'Hand-written release text.\n');
  const chore = { sha: '1'.repeat(40), short: '11111111', isMerge: false, subject: 'chore: housekeeping', body: '' };
  const section = buildSectionFromCommits([chore], {
    repo: dir,
    from: 'HEAD',
    to: 'HEAD',
    version: null,
    notesFile: notes,
    run: () => ({ status: 0, stdout: '1234567\n', stderr: '' }),
    readFile: readFileSync,
  });
  assert.match(section, /Hand-written release text\./);
  assert.match(section, /### Internal/);
  rmSync(dir, { recursive: true, force: true });
});

// --- CLI end-to-end ---------------------------------------------------------------

test('CLI on a real temp repo: sections print, exit 0', (t) => {
  const { dir, commit, git } = makeTempRepo(t);
  commit('feat(web): visible feature');
  commit('fix: a defect');
  commit('docs: guide');
  const head = git(['rev-parse', 'HEAD']);
  const base = git(['rev-parse', 'HEAD~3']);
  const result = spawnSync(process.execPath, [scriptPath, '--from', base, '--to', head, '--version', '0.2.0', '--repo', dir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /## 0\.2\.0 \(\d{4}-\d{2}-\d{2}\)/);
  assert.match(result.stdout, /### Features/);
  assert.match(result.stdout, /- web: visible feature \([0-9a-f]{8}\)/);
  assert.match(result.stdout, /### Fixes/);
});

test('CLI fails with exit 1 on an empty release without notes', (t) => {
  const { dir } = makeTempRepo(t);
  const result = spawnSync(process.execPath, [scriptPath, '--from', 'HEAD', '--to', 'HEAD', '--version', '9.9.9', '--repo', dir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to release an empty update/);
});

test('CLI falls back to release-notes/v<version>.md for an empty release', (t) => {
  const { dir, git } = makeTempRepo(t);
  const notesDir = path.join(dir, 'release-notes');
  spawnSync('mkdir', ['-p', notesDir]);
  writeFileSync(path.join(notesDir, 'v9.9.9.md'), 'Curated notes only.\n');
  const head = git(['rev-parse', 'HEAD']);
  const result = spawnSync(process.execPath, [scriptPath, '--from', 'HEAD', '--to', head, '--version', '9.9.9', '--repo', dir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Curated notes only\./);
});

// --- the first release (no previous tag): the range starts at the root commit -----

test('CLI first release: the root commit is inside the range and the notes file supplies the text', (t) => {
  const { dir, git } = makeTempRepo(t);
  const notesDir = path.join(dir, 'release-notes');
  spawnSync('mkdir', ['-p', notesDir]);
  writeFileSync(path.join(notesDir, 'v0.1.0-preview.1.md'), 'What is in this preview.\n');
  git(['tag', 'v0.1.0-preview.1']);
  const to = git(['rev-parse', 'HEAD']);
  const root = git(['rev-list', '--max-parents=0', 'HEAD']);
  const result = spawnSync(
    process.execPath,
    [scriptPath, '--from', root, '--to', to, '--version', '0.1.0-preview.1', '--repo', dir],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^## 0\.1\.0-preview\.1 \(\d{4}-\d{2}-\d{2}\) — Developer Preview 1\n/);
  assert.match(result.stdout, /This is Developer Preview 1 — an early, unsupported build/);
  assert.match(result.stdout, /What is in this preview\./);
  assert.doesNotMatch(result.stdout, /### Features/);
});

test('CLI first release without a notes file still refuses the empty update', (t) => {
  const { dir, git } = makeTempRepo(t);
  git(['tag', 'v0.1.0']);
  const to = git(['rev-parse', 'HEAD']);
  const root = git(['rev-list', '--max-parents=0', 'HEAD']);
  const result = spawnSync(process.execPath, [scriptPath, '--from', root, '--to', to, '--version', '0.1.0', '--repo', dir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to release an empty update/);
});

test('CLI rejects a version outside the grammar with exit 2', (t) => {
  const { dir } = makeTempRepo(t);
  const result = spawnSync(process.execPath, [scriptPath, '--from', 'HEAD', '--to', 'HEAD', '--version', '1.2.3-rc.1', '--repo', dir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /X\.Y\.Z-preview\.N/);
});

// --- CHANGELOG.md writing -----------------------------------------------------------

const SEED = '# Changelog\n\nHeader prose stays.\n\n## 0.1.0 (2026-12-01)\n\nOld section content.\n';

test('applySection inserts before the first heading and preserves the rest', () => {
  const merged = applySection(SEED, '## 0.2.0 (2026-12-13)\n\nNew.\n', '0.2.0');
  const lines = merged.split('\n');
  assert.equal(lines[0], '# Changelog');
  assert.ok(merged.indexOf('## 0.2.0') < merged.indexOf('## 0.1.0'));
  assert.match(merged, /Header prose stays\./);
  assert.match(merged, /Old section content\./);
  assert.ok(lines[lines.length - 2] === 'Old section content.' || lines[lines.length - 1] === '');
});

test('applySection replaces only the target version section', () => {
  const withOld = `${SEED}## 0.2.0 (2026-12-12)\n\nStale draft.\n`;
  const merged = applySection(withOld, '## 0.2.0 (2026-12-13)\n\nFresh.\n', '0.2.0');
  assert.doesNotMatch(merged, /Stale draft\./);
  assert.match(merged, /Fresh\./);
  assert.match(merged, /## 0\.1\.0 \(2026-12-01\)/);
  assert.match(merged, /Old section content\./);
  assert.equal(merged.match(/## 0\.2\.0/g)?.length, 1);
});

test('applySection on an empty file creates the changelog', () => {
  assert.equal(applySection('', '## Unreleased\n\nNew.\n', null), '## Unreleased\n\nNew.\n');
});

test('CLI --write updates CHANGELOG.md in the repo', (t) => {
  const { dir, commit, git } = makeTempRepo(t);
  writeFileSync(path.join(dir, 'CHANGELOG.md'), SEED);
  commit('feat(web): written feature');
  const head = git(['rev-parse', 'HEAD']);
  const base = git(['rev-parse', 'HEAD~1']);
  const result = spawnSync(
    process.execPath,
    [scriptPath, '--from', base, '--to', head, '--version', '0.3.0', '--write', '--repo', dir],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const written = readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
  assert.match(written, /## 0\.3\.0/);
  assert.match(written, /written feature/);
  assert.match(written, /## 0\.1\.0 \(2026-12-01\)/);
});

// --- arg parsing ---------------------------------------------------------------------

test('parseArgs requires --from and defaults to HEAD/Unreleased', () => {
  const args = parseArgs(['--from', 'v1.0.0']);
  assert.equal(args.from, 'v1.0.0');
  assert.equal(args.to, 'HEAD');
  assert.equal(args.version, null);
  assert.equal(args.write, false);
  assert.throws(() => parseArgs(['--to', 'HEAD']), /--from is required/);
  assert.throws(() => parseArgs(['--from', 'a', '--bogus']), /unknown argument/);
});

test('main() returns 2 on usage errors', () => {
  const out = [];
  const code = main(['--bogus'], run, { write: (s) => out.push(s) }, { write: (s) => out.push(s) });
  assert.equal(code, 2);
  assert.match(out.join(''), /unknown argument/);
});
