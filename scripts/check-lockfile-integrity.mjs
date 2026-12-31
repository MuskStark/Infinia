#!/usr/bin/env node
/**
 * check-lockfile-integrity.mjs — supply-chain gate for the root yarn.lock
 * (security-audit item `deps:conditioned-native-no-lockfile-checksum`,
 * specs/computer R16 〔2026-12-30 补 · 安全审查〕).
 *
 * What it enforces
 *   U. Every npm lockfile entry WITHOUT a `conditions:` field must carry a
 *      checksum line `<cacheKey>/<128 hex>`; Yarn validates it on every
 *      install and `checksumBehavior: throw` turns a mismatch into YN0018.
 *   W. Every checksum line present anywhere must be well-formed:
 *      `<cacheKey>/<128 hex>` with the cacheKey taken from the lockfile's
 *      `__metadata.cacheKey` (10c0 today). A checksum whose hash part is not
 *      bare hex (e.g. a base64 body) splits into a DIFFERENT cacheKey in
 *      Yarn's parser, which silently downgrades the mismatch behavior of that
 *      package to `update` — a malformed checksum is treated as no checksum.
 *   P. Every npm entry WITH a `conditions:` field (the per-OS/CPU/libc binary
 *      variants: esbuild, @rolldown/binding-*, @tailwindcss/oxide-*,
 *      lightningcss-*, @img/sharp-libvips-*, @cherrystudio/computer-use-*)
 *      must be covered by scripts/lockfile-platform-integrity.json, which
 *      pins the SHA-512 of the npm registry tarball for that exact
 *      name@version. Yarn >=4.2 by design never persists nor validates
 *      lockfile checksums for such conditionally-installed packages, so the
 *      pin file — not yarn.lock — is the auditable integrity record for them.
 *   S. Pin hygiene: every pin must map to a conditioned entry in the current
 *      lockfile (stale pins fail) and every pin value must be 128 hex chars.
 *   K. Unknown resolution kinds (git/http/link/portal/file) fail loud instead
 *      of passing unclassified.
 *
 * Patch entries (`@patch:`) are exempt from U: their integrity is the patch
 * hash embedded in the resolution string, which Yarn validates itself.
 * Workspace entries are skipped.
 *
 * Usage:
 *   node scripts/check-lockfile-integrity.mjs                 run the gate
 *     --lockfile <path>   inspect another lockfile (tests)
 *     --pins <path>       use another pins file (tests)
 *     --update-pins       regenerate the pins file from the npm registry
 *                         (network; run after a dependency bump)
 *     --verify-tarballs   re-download every pinned tarball and compare
 *                         SHA-512 against the pins (network, ~1 GB; release
 *                         verification, not an every-commit gate)
 *
 * Exit codes: 0 clean · 1 violations · 2 usage or internal error — a fence
 * must fail loud, never silently pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOCKFILE = path.join(SCRIPT_DIR, '..', 'yarn.lock');
const DEFAULT_PINS = path.join(SCRIPT_DIR, 'lockfile-platform-integrity.json');
const REGISTRY = 'https://registry.yarnpkg.com';
const CHECKSUM_FORMAT = /^[0-9a-f]{128}$/;

/** Parse a yarn.lock into entries: { header, fields, order }. */
export function parseLockfile(text) {
  const entries = [];
  let cacheKey = null;
  for (const block of text.split('\n\n')) {
    if (!block.trim()) continue;
    if (block.startsWith('#')) continue;
    if (block.startsWith('__metadata:')) {
      const m = block.match(/^ {2}cacheKey: ([^\n]+)$/m);
      if (m) cacheKey = m[1];
      continue;
    }
    const header = block.split('\n', 1)[0];
    const fields = {};
    const order = [];
    for (const line of block.split('\n').slice(1)) {
      const fm = line.match(/^ {2}([A-Za-z][\w.]*): ?(.*)$/);
      if (fm) {
        const value = fm[2].startsWith('"') && fm[2].endsWith('"') ? fm[2].slice(1, -1) : fm[2];
        fields[fm[1]] = value;
        order.push(fm[1]);
      }
    }
    entries.push({ header, fields, order });
  }
  return { entries, cacheKey };
}

/** npm entries: `name@npm:version`; workspace/patch and other protocols excluded. */
export function classifyEntry(entry) {
  const resolution = entry.fields.resolution ?? '';
  if (resolution.includes('@workspace:')) return 'workspace';
  if (resolution.includes('@patch:')) return 'patch';
  const m = resolution.match(/^(.+)@npm:(.+)$/);
  if (m) return { kind: 'npm', name: m[1], version: m[2] };
  return 'unknown';
}

/**
 * Run every rule; returns { violations: string[], counts: {...} }.
 * `pins` maps `<name>@<version>` -> sha512 hex of the registry tarball.
 */
export function checkLockfile(lockText, pins) {
  const { entries, cacheKey } = parseLockfile(lockText);
  const violations = [];
  const counts = { entries: entries.length, npm: 0, conditioned: 0, patch: 0, workspace: 0 };
  const conditionedKeys = new Set();

  if (!cacheKey) violations.push('lockfile has no __metadata.cacheKey; cannot define a well-formed checksum');

  for (const entry of entries) {
    const kind = classifyEntry(entry);
    if (kind === 'workspace') {
      counts.workspace += 1;
      continue;
    }
    if (kind === 'patch') {
      counts.patch += 1;
      noteMalformedChecksum(violations, entry, cacheKey);
      continue;
    }
    if (kind === 'unknown') {
      violations.push(`${entry.header}: unrecognised resolution "${entry.fields.resolution}" — extend this gate before adding new dependency kinds`);
      continue;
    }
    counts.npm += 1;
    noteMalformedChecksum(violations, entry, cacheKey);
    if (entry.fields.conditions) {
      counts.conditioned += 1;
      const key = `${kind.name}@${kind.version}`;
      conditionedKeys.add(key);
      const pin = pins[key];
      if (pin === undefined) {
        violations.push(`${entry.header}: platform-conditioned package ${key} has no integrity pin in the pins file — run --update-pins after a dependency bump`);
      } else if (!CHECKSUM_FORMAT.test(pin)) {
        violations.push(`${entry.header}: pin for ${key} is not 128 hex chars`);
      }
    } else if (!entry.fields.checksum) {
      violations.push(`${entry.header}: npm entry without conditions has no checksum — regenerate the lockfile with Yarn so it fetches and records one`);
    }
  }

  for (const key of Object.keys(pins)) {
    if (!conditionedKeys.has(key)) {
      violations.push(`pins file entry ${key} matches no conditioned lockfile entry — remove it or update yarn.lock`);
    }
    if (!CHECKSUM_FORMAT.test(pins[key])) {
      violations.push(`pins file entry ${key} is not 128 hex chars`);
    }
  }

  return { violations, counts, cacheKey };
}

function noteMalformedChecksum(violations, entry, cacheKey) {
  const checksum = entry.fields.checksum;
  if (checksum === undefined) return;
  const prefix = cacheKey ? `${cacheKey}/` : '';
  if (prefix && checksum.startsWith(prefix)) {
    if (!CHECKSUM_FORMAT.test(checksum.slice(prefix.length))) {
      violations.push(`${entry.header}: checksum does not continue the lockfile cacheKey with 128 hex chars — a non-hex hash part silently disables Yarn's validation for this package`);
    }
    return;
  }
  violations.push(`${entry.header}: checksum "${checksum.slice(0, 24)}…" does not start with the lockfile cacheKey "${prefix}" — treat it as malformed rather than trusting it`);
}

/** Fetch one registry packument with retries. */
function fetchJson(url, attempts = 4) {
  const once = () => new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { accept: 'application/json' }, timeout: 60_000 }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
  const run = async n => {
    try {
      return await once();
    } catch (error) {
      if (n <= 1) throw error;
      await new Promise(r => setTimeout(r, 1500 * (attempts - n + 1)));
      return run(n - 1);
    }
  };
  return run(attempts);
}

/** Download a URL into a Buffer with retries. */
function fetchBuffer(url, attempts = 3) {
  const once = () => new Promise((resolve, reject) => {
    https.get(url, { timeout: 120_000 }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    })
      .on('error', reject);
  });
  const run = async n => {
    try {
      return await once();
    } catch (error) {
      if (n <= 1) throw error;
      await new Promise(r => setTimeout(r, 1500 * (attempts - n + 1)));
      return run(n - 1);
    }
  };
  return run(attempts);
}

/** Regenerate the pins file from the registry (network). */
export async function updatePins(lockText, registry = REGISTRY) {
  const { entries } = parseLockfile(lockText);
  const wanted = [];
  const names = new Set();
  for (const entry of entries) {
    const kind = classifyEntry(entry);
    if (kind !== 'workspace' && kind !== 'patch' && kind !== 'unknown' && entry.fields.conditions) {
      wanted.push(kind);
      names.add(kind.name);
    }
  }
  const packuments = new Map();
  const queue = [...names];
  const worker = async () => {
    while (queue.length > 0) {
      const name = queue.shift();
      packuments.set(name, await fetchJson(`${registry}/${name.replace('/', '%2f')}`));
    }
  };
  await Promise.all(Array.from({ length: 8 }, () => worker()));
  const pins = {};
  for (const { name, version } of wanted) {
    const dist = packuments.get(name)?.versions?.[version]?.dist;
    if (!dist?.integrity?.startsWith('sha512-')) {
      throw new Error(`registry publishes no sha512 integrity for ${name}@${version}`);
    }
    pins[`${name}@${version}`] = Buffer.from(dist.integrity.slice('sha512-'.length), 'base64').toString('hex');
  }
  return { pins, generatedAt: new Date().toISOString().slice(0, 10) };
}

/** Verify the pinned tarball bytes against the pins (network). */
export async function verifyTarballs(pins, registry = REGISTRY) {
  const violations = [];
  const keys = Object.keys(pins);
  const queue = [...keys];
  const worker = async () => {
    while (queue.length > 0) {
      const key = queue.shift();
      const at = key.lastIndexOf('@');
      const name = key.slice(0, at);
      const version = key.slice(at + 1);
      const url = `${registry}/${name.replace('/', '%2f')}/-/${name.split('/').pop()}-${version}.tgz`;
      const bytes = await fetchBuffer(url);
      const hash = crypto.createHash('sha512').update(bytes).digest('hex');
      if (hash !== pins[key]) {
        violations.push(`${key}: registry tarball sha512 ${hash} does not match the pin`);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, () => worker()));
  return { violations, checked: keys.length };
}

function readPins(file) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof doc.packages !== 'object' || doc.packages === null) {
    throw new Error(`pins file ${file} has no "packages" object`);
  }
  return doc;
}

async function mainAsync() {
  const argv = process.argv.slice(2);
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--update-pins' || arg === '--verify-tarballs') {
      flags[arg.slice(2)] = true;
    } else if (arg === '--lockfile' || arg === '--pins') {
      if (i + 1 >= argv.length) {
        console.error(`check-lockfile-integrity: ${arg} needs a path argument`);
        process.exit(2);
      }
      flags[arg.slice(2)] = argv[++i];
    } else {
      console.error('usage: node scripts/check-lockfile-integrity.mjs [--lockfile <path>] [--pins <path>] [--update-pins] [--verify-tarballs]');
      process.exit(2);
    }
  }
  const lockfile = flags.lockfile ?? DEFAULT_LOCKFILE;
  const pinsFile = flags.pins ?? DEFAULT_PINS;
  let lockText;
  try {
    lockText = fs.readFileSync(lockfile, 'utf8');
  } catch (error) {
    console.error(`check-lockfile-integrity: cannot read ${lockfile}: ${error.message}`);
    process.exit(2);
  }

  try {
    if (flags['update-pins']) {
      const { pins, generatedAt } = await updatePins(lockText);
      const existing = readPins(pinsFile);
      const doc = {
        $comment: typeof existing.$comment === 'string' ? existing.$comment : '',
        encoding: 'sha512-hex of the npm registry tarball for the exact name@version',
        generatedAt,
        packages: Object.fromEntries(Object.entries(pins).sort(([a], [b]) => (a < b ? -1 : 1))),
      };
      fs.writeFileSync(pinsFile, `${JSON.stringify(doc, null, 2)}\n`);
      console.log(`wrote ${Object.keys(pins).length} pins to ${path.basename(pinsFile)} (generatedAt ${generatedAt})`);
      return;
    }
    const doc = readPins(pinsFile);
    if (flags['verify-tarballs']) {
      const { violations, checked } = await verifyTarballs(doc.packages);
      report(violations, { checked });
      return;
    }
    const { violations, counts } = checkLockfile(lockText, doc.packages);
    report(violations, counts);
  } catch (error) {
    console.error(`check-lockfile-integrity: ${error.message}`);
    process.exit(2);
  }
}

function report(violations, counts) {
  if (violations.length > 0) {
    console.error(`check-lockfile-integrity: ${violations.length} violation(s):`);
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  const detail = counts.checked !== undefined
    ? `${counts.checked} pinned tarballs verified`
    : `entries ${counts.entries} (npm ${counts.npm}, conditioned ${counts.conditioned}, patch ${counts.patch}, workspace ${counts.workspace})`;
  console.log(`check-lockfile-integrity: ok — ${detail}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  mainAsync();
}
