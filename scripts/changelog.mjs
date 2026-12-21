#!/usr/bin/env node
// changelog.mjs — release notes from Conventional Commits (release card,
// 2026-12-13). Groups the commits in a revision range into Features / Fixes /
// Documentation / Internal sections, prints the section as Markdown and, with
// --write, inserts or replaces just that version's section at the top of
// CHANGELOG.md — other versions' sections are never touched.
//
//   node scripts/changelog.mjs --from <rev> --to <rev> [--version X.Y.Z[-preview.N]]
//        [--write] [--notes-file <path>]
//
// The "no empty update" rule: a release with no feat and no fix commit fails
// (exit 1) unless a hand-written notes file is available — the explicit
// --notes-file, or `release-notes/vX.Y.Z.md` in the repo — and its text is
// then used as the release body.
//
// Pre-release versions (pre-release card, 2026-12-14): `--version` accepts
// `X.Y.Z-preview.N`; the heading becomes
// `## X.Y.Z-preview.N (date) — Developer Preview N` and the body STARTS with
// the fixed English Developer Preview banner (before the hand-written notes
// and any commit sections). The FIRST release passes the root commit as
// `--from`; the range then includes the root itself, whose `chore:` header
// contributes nothing to Features/Fixes — the hand-written notes supply the
// text.
//
// Exit codes: 0 ok, 1 empty release without a notes file, 2 usage/git error.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseConventionalHeader } from './lib/commits.mjs';
import { changelogHeading, parseVersion, previewBanner } from './lib/version.mjs';

const USAGE = `usage: node scripts/changelog.mjs --from <rev> [--to <rev>] [--version X.Y.Z] [--write] [--notes-file <path>]

Groups the range's commits into Features / Fixes / Documentation / Internal
sections (release: commits and merge commits are dropped, the scope is kept).
Prints the section; --write also inserts/replaces it in CHANGELOG.md.

The diff link under the heading comes from the checkout's origin remote
(git remote get-url origin); with no github.com origin the section carries
no link.

exit codes: 0 ok, 1 empty release without notes file, 2 usage or git error`;

const SECTION_ORDER = [
  ['feat', 'Features'],
  ['fix', 'Fixes'],
  ['docs', 'Documentation'],
  ['internal', 'Internal'],
  ['other', 'Other'],
]
const INTERNAL_TYPES = new Set(['refactor', 'test', 'chore', 'ci', 'build', 'perf'])

export class UsageError extends Error {}

export function parseArgs(argv) {
  let from = null;
  let to = 'HEAD';
  let version = null;
  let write = false;
  let notesFile = null;
  let repo = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    const take = (what) => {
      if (value === undefined || value === '') throw new UsageError(`${flag} requires an argument`);
      i++;
      return value;
    };
    if (flag === '--from') from = take();
    else if (flag === '--to') to = take();
    else if (flag === '--version') version = take();
    else if (flag === '--write') write = true;
    else if (flag === '--notes-file') notesFile = take();
    else if (flag === '--repo') repo = take();
    else throw new UsageError(`unknown argument ${JSON.stringify(flag)}`);
  }
  if (from === null) throw new UsageError('--from is required');
  if (version !== null) parseVersion(version);
  return { from, to, version, write, notesFile, repo };
}

/** One commit record: full sha, short sha, merge flag, header, body. */
function collectCommits(repo, from, to, run) {
  // The first release has no previous tag, so `from` is the ROOT commit; the
  // range `root..to` would exclude the root itself, and a range over a parent
  // of the root does not resolve. Detect a parentless `from` (rev-parse of
  // `from^` fails) and log the single revision `to` instead — every commit
  // from the root on is inside the release (pre-release card, 2026-12-14).
  const parent = run('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${from}^`]);
  const range = parent.status === 0 ? `${from}..${to}` : to;
  const result = run('git', ['-C', repo, 'log', '--format=%H%x1f%P%x1f%s%x1f%b%x1e', range]);
  if (result.status !== 0) {
    throw new UsageError(`git log failed for ${from}..${to}: ${result.stderr.trim()}`);
  }
  return result.stdout
    .split('\x1e')
    .map((entry) => entry.replace(/^\n/, ''))
    .filter((entry) => entry.trim() !== '')
    .map((entry) => {
      const [sha, parents, subject, body] = entry.split('\x1f');
      return {
        sha: sha ?? '',
        short: (sha ?? '').slice(0, 8),
        isMerge: (parents ?? '').trim().split(/\s+/).filter((p) => p !== '').length > 1,
        subject: subject ?? '',
        body: (body ?? '').replace(/\n$/, ''),
      };
    });
}

/** Groups the range into the changelog sections; merges and `release:` are dropped. */
export function groupCommits(commits) {
  const groups = new Map(SECTION_ORDER.map(([key, label]) => [key, { label, entries: [] }]));
  for (const commit of commits) {
    if (commit.isMerge) continue;
    const parsed = parseConventionalHeader(commit.subject);
    if (parsed === null) continue;
    if (parsed.type === 'release') continue;
    const key = parsed.type === 'feat' ? 'feat' : parsed.type === 'fix' ? 'fix' : parsed.type === 'docs' ? 'docs' : INTERNAL_TYPES.has(parsed.type) ? 'internal' : 'other';
    const scope = parsed.scope !== '' ? `${parsed.scope}: ` : '';
    const subject = parsed.breaking ? `${parsed.subject} (breaking)` : parsed.subject;
    groups.get(key)?.entries.push(`- ${scope}${subject} (${commit.short})`);
  }
  return groups;
}

/** Resolves `from`/`to` to short shas for the diff link. */
function shortRev(repo, rev, run) {
  const result = run('git', ['-C', repo, 'rev-parse', '--short', rev]);
  if (result.status !== 0) throw new UsageError(`cannot resolve ${JSON.stringify(rev)}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

/**
 * The GitHub repo base URL from the checkout's origin remote —
 * `git@github.com:owner/repo.git` and `https://github.com/owner/repo.git`
 * both normalize to `https://github.com/owner/repo`. `null` when there is no
 * origin or it is not GitHub (no diff link is emitted then). The repo slug
 * never appears in this source: the provenance gate keeps the old product
 * name out of the rebuild, and the URL is runtime data of the checkout.
 */
export function resolveCompareBase(repo, run) {
  const result = run('git', ['-C', repo, 'remote', 'get-url', 'origin']);
  if (result.status !== 0) return null;
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(result.stdout.trim());
  if (match === null) return null;
  return `https://github.com/${match[1]}/${match[2]}`;
}

/** Reads the hand-written notes, if any: explicit file first, then release-notes/v<version>.md. */
export function handWrittenNotes(repo, version, notesFile, readFile = readFileSync) {
  const candidates = [];
  if (notesFile !== null) candidates.push(notesFile);
  if (version !== null) candidates.push(join(repo, 'release-notes', `v${version}.md`));
  for (const path of candidates) {
    if (existsSync(path)) return readFile(path, 'utf8').trim();
  }
  return null;
}

/** Builds the Markdown section for the range. Throws EmptyRelease per the no-empty-update rule. */
export function buildSection(options) {
  const commits = collectCommits(options.repo, options.from, options.to, options.run);
  return buildSectionFromCommits(commits, options);
}

/** Section assembly from commit records (test seam over git). */
export function buildSectionFromCommits(commits, { repo, from, to, version, notesFile, run, readFile }) {
  const groups = groupCommits(commits);
  const hasUserFacing = groups.get('feat')?.entries.length > 0 || groups.get('fix')?.entries.length > 0;
  const notes = hasUserFacing ? null : handWrittenNotes(repo, version, notesFile, readFile);
  if (!hasUserFacing && notes === null) {
    throw new EmptyRelease(
      `no feat or fix commit in ${from}..${to} and no hand-written notes file — refusing to release an empty update`,
    );
  }
  const preview = version !== null ? parseVersion(version) : null;
  const heading = version !== null ? changelogHeading(version, new Date().toISOString().slice(0, 10)) : '## Unreleased';
  const compareBase = resolveCompareBase(repo, run);
  const link = compareBase === null ? null : `${compareBase}/compare/${shortRev(repo, from, run)}...${shortRev(repo, to, run)}`;
  const lines = [heading, ''];
  if (link !== null) lines.push(link, '');
  // A developer preview's body STARTS with the fixed banner (pre-release
  // card, 2026-12-14) — before any commit sections. The hand-written notes
  // file may already carry the banner line; never print it twice.
  if (preview !== null && preview.preview !== null) {
    const banner = previewBanner(preview.preview, preview.channel ?? 'preview');
    lines.push(banner, '');
    if (notes !== null && notes.startsWith(banner)) {
      const rest = notes.slice(banner.length).replace(/^\s+/, '');
      if (rest !== '') lines.push(rest, '');
    } else if (notes !== null) {
      lines.push(notes, '');
    }
  } else if (notes !== null) {
    lines.push(notes, '');
  }
  for (const [key, { label, entries }] of groups) {
    if (entries.length === 0) continue;
    lines.push(`### ${label}`, '', ...entries, '');
  }
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return `${lines.join('\n')}\n`;
}

/** The no-empty-update rule failure (exit 1). */
export class EmptyRelease extends Error {}

/**
 * Rewrites only the target version's section in the changelog text: an
 * existing `## <version>` (or `## Unreleased`) heading is replaced up to the
 * next `## ` heading; otherwise the section is inserted before the first
 * heading. Everything else stays byte-identical.
 */
export function applySection(changelogText, sectionText, version) {
  const headingPrefix = `## ${version ?? 'Unreleased'}`;
  const lines = changelogText.split('\n');
  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('## ')) headings.push(i);
  }
  const target = headings.find((i) => lines[i] === headingPrefix || lines[i].startsWith(`${headingPrefix} (`));
  const section = sectionText.trimEnd();
  if (target !== undefined) {
    // Replace exactly the target section; other versions' sections and the
    // preamble stay byte-identical.
    const next = headings.find((i) => i > target) ?? lines.length;
    const before = lines.slice(0, target).join('\n').replace(/\n+$/, '');
    const after = lines.slice(next).join('\n').replace(/\n+$/, '');
    const parts = [before, section];
    if (after !== '') parts.push(after);
    return `${parts.join('\n\n')}\n`;
  }
  if (headings.length === 0) {
    const base = changelogText.replace(/\n+$/, '');
    return base === '' ? `${section}\n` : `${base}\n\n${section}\n`;
  }
  const first = headings[0];
  const before = lines.slice(0, first).join('\n').replace(/\n+$/, '');
  const after = lines.slice(first).join('\n').replace(/\n+$/, '');
  return `${before}\n\n${section}\n\n${after}\n`;
}

export function main(argv, run, stdout, stderr, readFile = readFileSync, writeFile = writeFileSync) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`changelog: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`);
    return 2;
  }
  let section;
  try {
    section = buildSection({ repo: args.repo, from: args.from, to: args.to, version: args.version, notesFile: args.notesFile, run, readFile });
  } catch (error) {
    if (error instanceof EmptyRelease) {
      stderr.write(`changelog: ${error.message}\n`);
      return 1;
    }
    stderr.write(`changelog: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  stdout.write(section);
  if (args.write) {
    const changelogPath = join(args.repo, 'CHANGELOG.md');
    const existing = existsSync(changelogPath) ? readFile(changelogPath, 'utf8') : '# Changelog\n';
    writeFile(changelogPath, applySection(existing, section, args.version));
    // The "wrote" note goes to stderr so callers can capture the section
    // itself from stdout (the release workflow stores it as the notes file).
    stderr.write(`changelog: wrote ${changelogPath}\n`);
  }
  return 0;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1].replace(/\/$/, '');
if (isMain) {
  const run = (file, args) => spawnSync(file, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  process.exit(main(process.argv.slice(2), run, process.stdout, process.stderr));
}
