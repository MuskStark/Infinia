#!/usr/bin/env node
// check-file-size.mjs — Infinia file-size gate (rebuild card R0.4).
//
// Scans one or more roots for source files (.ts .tsx .css .mjs .json, skipping
// dist/ and node_modules/) and fails when a file exceeds the line limit
// (default 500). Written from the card description in
// the rebuild plan; no prior implementation was consulted.
//
// Exit codes:
//   0  every scanned file is within the limit
//   1  at least one file exceeds the limit
//   2  usage error or a root that does not exist

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SCANNED_EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.mjs', '.json']);
const SKIPPED_DIRECTORIES = new Set(['dist', 'node_modules']);
const DEFAULT_LIMIT = 500;

const USAGE = `usage: node scripts/check-file-size.mjs --root <dir> [--root <dir> ...] [--limit <n>]

Scans each root for .ts .tsx .css .mjs .json files (skipping dist/ and
node_modules/) and fails when a file exceeds the line limit (default 500).

exit codes: 0 within limit, 1 over limit, 2 usage error or missing root`;

export class UsageError extends Error {}

export function parseArgs(argv) {
  const roots = [];
  let limit = DEFAULT_LIMIT;
  let limitSeen = false;

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--root') {
      if (value === undefined || value === '') {
        throw new UsageError('--root requires a directory argument');
      }
      roots.push(value);
      i++;
    } else if (flag === '--limit') {
      if (limitSeen) throw new UsageError('--limit given more than once');
      if (value === undefined) throw new UsageError('--limit requires a number argument');
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new UsageError(`--limit must be a positive integer, got ${JSON.stringify(value)}`);
      }
      limit = parsed;
      limitSeen = true;
      i++;
    } else {
      throw new UsageError(`unexpected argument: ${flag}`);
    }
  }

  if (roots.length === 0) {
    throw new UsageError('at least one --root is required');
  }
  return { roots, limit };
}

// Lines are newline-count based; a final line without a trailing newline
// still counts as one line.
export function countLines(content) {
  let lines = 0;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) lines++;
  }
  if (content.length > 0 && !content.endsWith('\n')) lines++;
  return lines;
}

export function collectFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) walk(join(dir, entry.name));
      } else if (entry.isFile() && SCANNED_EXTENSIONS.has(extname(entry.name))) {
        files.push(join(dir, entry.name));
      }
    }
  };
  walk(root);
  return files.sort();
}

export function findViolations(root, limit) {
  const violations = [];
  for (const file of collectFiles(root)) {
    const lines = countLines(readFileSync(file, 'utf8'));
    if (lines > limit) violations.push({ file, lines });
  }
  return violations;
}

export function run(argv, { out = console.log, err = console.error } = {}) {
  let roots;
  let limit;
  try {
    ({ roots, limit } = parseArgs(argv));
  } catch (error) {
    if (error instanceof UsageError) {
      err(`error: ${error.message}`);
      err(USAGE);
      return 2;
    }
    throw error;
  }

  const missing = roots.filter((root) => !isDirectory(root));
  for (const root of missing) {
    err(`error: root does not exist: ${root}`);
  }
  if (missing.length > 0) return 2;

  let scanned = 0;
  const violations = [];
  for (const root of roots) {
    violations.push(...findViolations(root, limit));
    scanned += collectFiles(root).length;
  }

  if (violations.length > 0) {
    out(`${violations.length} file(s) over the ${limit}-line limit:`);
    for (const { file, lines } of violations) {
      out(`${file}: ${lines} lines (limit ${limit})`);
    }
    return 1;
  }

  out(`ok: ${scanned} file(s) within the ${limit}-line limit`);
  return 0;
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  process.exitCode = run(process.argv.slice(2));
}
