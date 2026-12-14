#!/usr/bin/env node
/**
 * third-party-inventory.mjs — licence inventory for a Yarn (Berry) lockfile.
 *
 * Reads every installable entry in the lockfile (npm / git resolutions; workspace,
 * link and portal resolutions are first-party or symlinks and are skipped), then
 * takes each package's `license` field from that package's own package.json under
 * `<root>/node_modules`. It never reads any other source file.
 *
 * Usage:
 *   node scripts/third-party-inventory.mjs [--lockfile <path>] [--root <dir>] [--output <path>]
 *
 *     --lockfile <path>  Input Yarn lockfile (default: <repo>/yarn.lock, where <repo>
 *                        is the directory that contains this script's parent).
 *     --root <dir>       Install root whose node_modules tree is searched for the
 *                        packages' package.json files (default: the lockfile's directory).
 *     --output <path>    Report file (default: <root>/THIRD-PARTY-NOTICES.md).
 *
 * The full report is always written to the output file: compatible entries as
 * name / version / licence, incompatible and missing entries in their own section.
 * If any entry has a licence that is not in the compatible list below, or a licence
 * that is missing or unresolvable, the script prints that list to stderr and exits
 * with code 1; otherwise it exits 0.
 *
 * Licence handling: a `license` field that is an SPDX expression is split on
 * parentheses, `OR` and `AND` and judged term by term. `OR` means one compatible
 * term suffices, `AND` means every term must be compatible. `X WITH <exception>`
 * is treated as incompatible (conservative: exceptions change the terms). A trailing
 * `*` on an identifier (legacy npm style, e.g. `MIT*`) is ignored.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPATIBLE_LICENCES = new Set([
  'MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Apache-2.0', 'MPL-2.0',
  'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later',
  'GPL-2.0-or-later', 'GPL-3.0', 'GPL-3.0-only', 'AGPL-3.0', 'AGPL-3.0-only',
  'AGPL-3.0-or-later', '0BSD', 'CC0-1.0', 'Unlicense', 'Python-2.0',
  'BlueOak-1.0.0', 'WTFPL', 'BSL-1.0',
]);

const SKIPPED_PROTOCOLS = ['workspace', 'link', 'portal'];

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultRepo = resolve(scriptDir, '..');

function parseArgs(argv) {
  const args = { lockfile: join(defaultRepo, 'yarn.lock'), root: null, output: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--lockfile') args.lockfile = argv[(i += 1)];
    else if (argv[i] === '--root') args.root = argv[(i += 1)];
    else if (argv[i] === '--output') args.output = argv[(i += 1)];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  args.root = args.root ? resolve(args.root) : dirname(resolve(args.lockfile));
  if (!args.output) args.output = join(args.root, 'THIRD-PARTY-NOTICES.md');
  return args;
}

/** Split a lockfile descriptor like `"@scope/name@npm:^1"` into its package name. */
function descriptorName(descriptor) {
  const raw = descriptor.replace(/^"|"$/g, '');
  const protocolMatch = raw.match(/@(npm|workspace|link|portal|virtual|git(?:\+(?:ssh|https?|file))?|https?|file):/);
  if (protocolMatch) return raw.slice(0, protocolMatch.index);
  // Fallback: the range starts at the last `@` (package names only carry a leading scope).
  const at = raw.lastIndexOf('@');
  return at > 0 ? raw.slice(0, at) : raw;
}

/**
 * Parse a Yarn Berry lockfile into unique installable entries (one per distinct
 * `resolution`; workspace/link/portal resolutions are skipped as first-party).
 */
export function readLockfileEntries(text) {
  const entries = new Map();
  let current = null;
  const flush = () => {
    if (!current) return;
    if (!current.resolution) { current = null; return; } // __metadata or malformed header
    const protocol = (current.resolution.match(/@([^@]+):/) || [])[1] || '';
    if (!SKIPPED_PROTOCOLS.includes(protocol) && !entries.has(current.resolution)) {
      entries.set(current.resolution, { name: current.descriptors[0], version: current.version, resolution: current.resolution });
    }
    current = null;
  };
  for (const line of text.split('\n')) {
    if (/^__metadata:/.test(line)) { flush(); continue; }
    if (/^[^ \t#]/.test(line)) {
      flush();
      if (!/:$/.test(line.trim())) continue;
      current = { descriptors: line.trim().replace(/:$/, '').split(', ').map(descriptorName), version: null, resolution: null };
      continue;
    }
    if (!current || !/^ {2}\S/.test(line)) continue;
    const field = line.match(/^ {2}([^:\s]+): (.+)$/);
    if (!field) continue;
    if (field[1] === 'version') current.version = field[2];
    if (field[1] === 'resolution') current.resolution = field[2];
  }
  flush();
  return [...entries.values()];
}

/** Extract the licence identifier/expression from a package.json object. */
export function licenceOf(pkg) {
  if (!pkg || typeof pkg !== 'object') return null;
  const value = pkg.license ?? pkg.licence;
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object' && typeof value.type === 'string' && value.type.trim()) return value.type.trim();
  if (Array.isArray(value)) {
    const types = value.map((item) => (item && typeof item === 'object' ? item.type : item)).filter((t) => typeof t === 'string' && t.trim());
    if (types.length) return types.join(' AND ');
  }
  return null;
}

/** Evaluate an SPDX expression against the compatible list. Returns null if compatible, else a reason. */
export function incompatibleReason(expression) {
  const tokens = expression.match(/\(|\)|\*|[^()\s]+/g);
  if (!tokens) return 'empty licence expression';
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = () => tokens[pos++];

  const parseOr = () => { // one compatible operand suffices
    const reasons = [parseAnd()];
    while (peek() === 'OR') { eat(); reasons.push(parseAnd()); }
    if (peek() !== undefined && peek() !== ')') return `unparseable SPDX expression: ${expression}`;
    return reasons.includes(null) ? null : reasons.join(' | ');
  };
  const parseAnd = () => { // every operand must be compatible
    const reasons = [parseTerm()];
    while (peek() === 'AND') { eat(); reasons.push(parseTerm()); }
    const failures = reasons.filter((r) => r !== null);
    return failures.length ? failures.join(' & ') : null;
  };
  const parseTerm = () => {
    if (peek() === '(') {
      eat();
      const inner = parseOr();
      if (peek() !== ')') return `unbalanced parentheses in: ${expression}`;
      eat();
      return inner;
    }
    const id = eat();
    if (id === undefined) return 'unexpected end of expression';
    if (peek() === 'WITH') return `licence exception not accepted: ${id} WITH ${tokens[pos + 1]}`;
    const clean = id.replace(/\*$/, '');
    if (clean === 'UNLICENSED') return 'declared UNLICENSED (private package)';
    if (COMPATIBLE_LICENCES.has(clean)) return null;
    return `licence "${clean}" is not in the compatible list`;
  };
  return parseOr();
}

/**
 * Walk `<root>/node_modules` (symlinks are never followed, so workspace source
 * trees are not read) and map `name@version` -> package.json object.
 */
export function buildLicenceIndex(root) {
  const index = new Map();
  const walk = (dir) => {
    let dirents;
    try { dirents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue;
      const full = join(dir, dirent.name);
      if (dirent.isDirectory()) {
        if (dirent.name.startsWith('.') || dirent.name.startsWith('@')) {
          if (dirent.name.startsWith('@')) { walk(full); continue; }
          continue;
        }
        const manifestPath = join(full, 'package.json');
        if (existsSync(manifestPath)) {
          try {
            const pkg = JSON.parse(readFileSync(manifestPath, 'utf8'));
            if (typeof pkg.name === 'string' && typeof pkg.version === 'string') {
              const key = `${pkg.name}@${pkg.version}`;
              if (!index.has(key)) index.set(key, pkg);
            }
          } catch { /* unparseable manifest: leave unresolved, reported as missing */ }
        }
        walk(full); // nested node_modules inside the package directory
      }
    }
  };
  const modulesDir = join(root, 'node_modules');
  if (existsSync(modulesDir)) walk(modulesDir);
  return index;
}

function renderReport(lockName, entries, rows) {
  const compatible = rows.filter((r) => r.status === 'compatible');
  const problems = rows.filter((r) => r.status !== 'compatible');
  const table = (list) => [
    '| Package | Version | Licence |',
    '|---|---|---|',
    ...list.map((r) => `| ${r.name} | ${r.version ?? 'n/a'} | ${r.licence ?? '_(missing)_'} |`),
  ].join('\n');
  const problemTable = [
    '| Package | Version | Licence | Status |',
    '|---|---|---|---|',
    ...problems.map((r) => `| ${r.name} | ${r.version ?? 'n/a'} | ${r.licence ?? '_(missing)_'} | ${r.status}: ${r.reason} |`),
  ].join('\n');
  return [
    '# Third-party notices',
    '',
    `Generated by \`scripts/third-party-inventory.mjs\` from \`${lockName}\`. Do not edit by hand.`,
    '',
    `${rows.length} third-party packages: ${compatible.length} compatible, ${problems.length} incompatible or missing licence.`,
    '',
    '## Compatible licences',
    '',
    table(compatible),
    '',
    '## Incompatible or missing licences',
    '',
    problems.length ? problemTable : 'None.',
    '',
  ].join('\n');
}

export function main(argv) {
  const args = parseArgs(argv);
  const text = readFileSync(args.lockfile, 'utf8');
  const entries = readLockfileEntries(text);
  const index = buildLicenceIndex(args.root);

  const rows = entries.map((entry) => {
    const pkg = index.get(`${entry.name}@${entry.version}`);
    if (!pkg) {
      return { ...entry, licence: null, status: 'missing', reason: 'package.json not found (or name/version mismatch) under node_modules' };
    }
    const licence = licenceOf(pkg);
    if (!licence) return { ...entry, licence: null, status: 'missing', reason: 'no license field in package.json' };
    const reason = incompatibleReason(licence);
    return reason
      ? { ...entry, licence, status: 'incompatible', reason }
      : { ...entry, licence, status: 'compatible' };
  });

  writeFileSync(args.output, renderReport(basename(args.lockfile), entries, rows));

  const problems = rows.filter((r) => r.status !== 'compatible');
  const compatibleCount = rows.length - problems.length;
  process.stdout.write(`third-party-inventory: ${rows.length} packages, ${compatibleCount} compatible, ${problems.length} incompatible/missing\n`);
  process.stdout.write(`report written to ${args.output}\n`);
  for (const row of problems) process.stderr.write(`${row.name}@${row.version ?? 'n/a'} [${row.licence ?? 'missing'}] ${row.reason}\n`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
