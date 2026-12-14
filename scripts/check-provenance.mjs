#!/usr/bin/env node
/**
 * check-provenance.mjs — cut-over criterion B (the rebuild plan §0.2,
 * card R0.1): scan git-tracked text files for identifiers carried over from the 4.x
 * line / repo v1, and fail if any appear.
 *
 * Inputs, always read from the provenance/ directory next to this script (never from
 * the scanned repo):
 *   provenance/forbidden-patterns.txt  one JS RegExp source per line; blank lines and
 *                                      `#` lines are comments. The plan's table (§6,
 *                                      card R0.1) is the single source of patterns.
 *   provenance/scope.json              { "exemptRoots": [...] } — repo-relative paths
 *                                      exempted until R5.0 clears the whole list.
 *
 * Case handling: JS RegExp has no inline `(?i)`, so EVERY pattern is compiled with the
 * `i` flag. The plan writes its product-name row as `(?i)fengyu`; here it is stored
 * bare and still matches any casing. This makes the remaining rows case-insensitive
 * too — stricter for a fence, and requested by the card.
 *
 * Usage: node scripts/check-provenance.mjs [--repo <dir>]
 *   --repo  scan another git checkout (used by the tests). Defaults to the repository
 *           that contains this script.
 *
 * A tracked file is skipped when it sits under (or equals) an exempt root, has a
 * binary extension, is named yarn.lock, or contains a NUL byte once read.
 *
 * Exit codes: 0 clean · 1 hits found · 2 config or internal error — a fence must fail
 * loud, never silently pass.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const patternsPath = path.join(scriptDir, 'provenance', 'forbidden-patterns.txt');
const scopePath = path.join(scriptDir, 'provenance', 'scope.json');

/** Extensions never read as text; anything unlisted is still caught by the NUL sniff. */
const BINARY_EXTENSIONS = new Set([
  '7z', 'a', 'avif', 'bin', 'bmp', 'bz2', 'class', 'dat', 'db', 'der', 'dll', 'dmg',
  'eot', 'exe', 'flac', 'gif', 'gz', 'icns', 'ico', 'iso', 'jar', 'jks', 'jpeg', 'jpg',
  'keystore', 'm4a', 'mkv', 'mov', 'mp3', 'mp4', 'node', 'o', 'ogg', 'otf', 'pdf',
  'png', 'rar', 'so', 'sqlite', 'sqlite3', 'svgz', 'tgz', 'tif', 'tiff', 'tsdb',
  'ttf', 'wav', 'webm', 'webp', 'woff', 'woff2', 'xz', 'zip', 'zst',
]);

function fail(message) {
  console.error(`check-provenance: ${message}`);
  process.exit(2);
}

function parseArgs(argv) {
  const args = { repo: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') {
      i += 1;
      if (i >= argv.length) fail('--repo requires a directory argument');
      args.repo = argv[i];
    } else {
      fail(`unknown argument: ${argv[i]}`);
    }
  }
  return args;
}

function loadPatterns() {
  const raw = readFileSync(patternsPath, 'utf8');
  const patterns = [];
  for (const [index, line] of raw.split('\n').entries()) {
    const source = line.trim();
    if (source === '' || source.startsWith('#')) continue;
    try {
      patterns.push({ source, regex: new RegExp(source, 'i') });
    } catch (err) {
      fail(`invalid pattern at ${patternsPath}:${index + 1} (${source}): ${err.message}`);
    }
  }
  if (patterns.length === 0) fail(`no patterns loaded from ${patternsPath}`);
  return patterns;
}

function loadExemptRoots() {
  let scope;
  try {
    scope = JSON.parse(readFileSync(scopePath, 'utf8'));
  } catch (err) {
    fail(`cannot read ${scopePath}: ${err.message}`);
  }
  const roots = scope.exemptRoots;
  if (!Array.isArray(roots) || roots.some((root) => typeof root !== 'string' || root === '')) {
    fail(`${scopePath}: "exemptRoots" must be an array of non-empty strings`);
  }
  return roots;
}

function isExempt(filePath, exemptRoots) {
  return exemptRoots.some((root) => filePath === root || filePath.startsWith(`${root}/`));
}

function listTrackedFiles(repoDir) {
  // Tracked files plus untracked, non-ignored ones: new v2 files must be scanned before they are ever staged.
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: repoDir,
    encoding: 'buffer',
    // Untracked output can be large (old build trees); listing names only, so allow a big buffer.
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error) fail(`cannot run git in ${repoDir}: ${result.error.message}`);
  if (result.status !== 0) {
    fail(`git ls-files failed in ${repoDir}: ${String(result.stderr).trim() || `exit ${result.status}`}`);
  }
  return String(result.stdout).split('\0').filter((entry) => entry !== '');
}

/** Returns [{ path, line, pattern }] for every (line, pattern) match in the file. */
function scanFile(filePath, repoRelativePath, patterns) {
  const hits = [];
  let content;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return hits; // tracked but absent from the worktree — nothing on disk to scan
  }
  if (content.includes('\u0000')) return hits; // binary without a listed extension
  for (const [index, line] of content.split('\n').entries()) {
    for (const pattern of patterns) {
      if (pattern.regex.test(line)) {
        hits.push({ path: repoRelativePath, line: index + 1, pattern: pattern.source });
      }
    }
  }
  return hits;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoDir = path.resolve(args.repo ?? path.join(scriptDir, '..'));
  const patterns = loadPatterns();
  const exemptRoots = loadExemptRoots();
  const tracked = listTrackedFiles(repoDir);

  const hits = [];
  let scanned = 0;
  let skipped = 0;
  for (const relPath of tracked) {
    const base = relPath.slice(relPath.lastIndexOf('/') + 1);
    const ext = path.extname(base).slice(1).toLowerCase();
    const skip = isExempt(relPath, exemptRoots) || base === 'yarn.lock' || BINARY_EXTENSIONS.has(ext);
    if (skip) {
      skipped += 1;
      continue;
    }
    hits.push(...scanFile(path.join(repoDir, relPath), relPath, patterns));
    scanned += 1;
  }

  if (hits.length > 0) {
    const files = new Set(hits.map((hit) => hit.path));
    for (const hit of hits) console.log(`${hit.path}:${hit.line}: ${hit.pattern}`);
    console.error(
      `check-provenance: FAILED — ${hits.length} hit(s) in ${files.size} file(s) `
      + `(${scanned} scanned, ${skipped} skipped)`,
    );
    process.exit(1);
  }
  console.log(
    `check-provenance: OK — ${scanned} file(s) scanned, ${skipped} skipped, `
    + `${patterns.length} pattern(s), ${exemptRoots.length} exempt root(s)`,
  );
}

main();
