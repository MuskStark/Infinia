#!/usr/bin/env node
// check-commits.mjs — commit message gate (release card, 2026-12-13).
//
// Checks every commit in a revision range for the repo's commit-message
// rule: Conventional Commits in English. The header must be
// `type(scope)!: subject` with type one of feat|fix|docs|refactor|test|chore|
// ci|build|perf|release, and the subject and body must carry no CJK
// characters. Merge commits are skipped. An empty range passes: there is
// nothing to check.
//
// CI calls it once per trigger:
//   pull_request → --range <base sha>..<merge sha>
//   push         → --range <github.event.before>..<pushed sha>
// The release workflow calls it on the previous tag..the release tag.
//
// A push whose `before` is no longer in the repository (a snapshot re-push
// replaces main's history) is checked as the head's commits that no tag
// reaches.
//
// Exit codes:
//   0  every commit in the range conforms (or the range is empty)
//   1  at least one commit breaks a rule
//   2  usage error or the head cannot be resolved

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { validateCommitMessage } from './lib/commits.mjs';

const USAGE = `usage: node scripts/check-commits.mjs --range <base>..<head> [--repo <dir>]

Checks every non-merge commit in the range for the repo's commit-message
rule: Conventional Commits in English, no CJK characters. An empty range
passes.

exit codes: 0 all conform (or empty range), 1 violations found, 2 usage error`;

export class UsageError extends Error {}

/** Parses `--range base..head` and the optional `--repo`; one range only. */
export function parseArgs(argv) {
  let range = null;
  let repo = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--range') {
      if (range !== null) throw new UsageError('--range given more than once');
      if (value === undefined || value === '') throw new UsageError('--range requires a base..head argument');
      if (!value.includes('..')) throw new UsageError(`--range must be base..head, got ${JSON.stringify(value)}`);
      range = value;
      i++;
    } else if (flag === '--repo') {
      if (value === undefined || value === '') throw new UsageError('--repo requires a directory argument');
      repo = value;
      i++;
    } else {
      throw new UsageError(`unknown argument ${JSON.stringify(flag)}`);
    }
  }
  if (range === null) throw new UsageError('--range is required');
  return { range, repo };
}

/**
 * Lists the commits in the range as `{ sha, isMerge, subject, body }` via
 * `git log`, oldest last. Exported for tests; the unit records are
 * separated by ASCII control bytes so any message content survives.
 *
 * A range whose base is not in the repository (a snapshot re-push replaces
 * main's history, so `github.event.before` names a commit that no longer
 * exists) falls back to the head's commits that no tag reaches — what the
 * push actually added.
 */
export function listCommits(repo, range, run) {
  const log = (...revisions) => run('git', ['-C', repo, 'log', '--format=%H%x1f%P%x1f%s%x1f%b%x1e', ...revisions]);
  let result = log(range);
  if (result.status !== 0) {
    const [base, head] = range.split('..');
    const baseKnown = base !== undefined && run('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`]).status === 0;
    if (baseKnown || head === undefined || head.includes('..')) {
      throw new UsageError(`git log failed for range ${JSON.stringify(range)}: ${result.stderr.trim()}`);
    }
    result = log(head, '--not', '--tags');
    if (result.status !== 0) {
      throw new UsageError(`git log failed for range ${JSON.stringify(range)}: ${result.stderr.trim()}`);
    }
  }
  return result.stdout
    .split('\x1e')
    .map((entry) => entry.replace(/^\n/, ''))
    .filter((entry) => entry.trim() !== '')
    .map((entry) => {
      const [sha, parents, subject, body] = entry.split('\x1f');
      return {
        sha: sha ?? '',
        isMerge: (parents ?? '').trim().split(/\s+/).filter((p) => p !== '').length > 1,
        subject: subject ?? '',
        body: (body ?? '').replace(/\n$/, ''),
      };
    });
}

export function main(argv, run, stdout, stderr) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`check-commits: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`);
    return 2;
  }
  let commits;
  try {
    commits = listCommits(args.repo, args.range, run);
  } catch (error) {
    stderr.write(`check-commits: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (commits.length === 0) {
    stdout.write(`check-commits: nothing to check in ${args.range}\n`);
    return 0;
  }
  let violations = 0;
  for (const commit of commits) {
    const reason = validateCommitMessage(commit);
    if (reason === null) continue;
    violations += 1;
    stdout.write(`${commit.sha.slice(0, 10)}: ${reason}\n  ${commit.subject}\n`);
  }
  if (violations > 0) {
    stdout.write(`check-commits: ${violations} of ${commits.length} commits break the commit-message rule\n`);
    return 1;
  }
  stdout.write(`check-commits: OK (${commits.length} commits)\n`);
  return 0;
}

const isMain =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1].replace(/\/$/, '');
if (isMain) {
  const run = (file, args) => spawnSync(file, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  process.exit(main(process.argv.slice(2), run, process.stdout, process.stderr));
}
