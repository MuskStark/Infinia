#!/usr/bin/env node
// build-update-feed.mjs — the release pipeline's update-source writer
// (release card, 2026-12-13). Produces exactly the file formats the desktop
// updater reads today:
//
//   macos  → Squirrel.Mac `releases.json`
//            {"currentRelease":"X.Y.Z","releases":[{"version":"X.Y.Z",
//              "updateTo":{"version","pub_date","url","notes","signed":false}}]}
//            (specs/desktop「更新源文件」; `signed: false` marks the unsigned
//            release artifacts so the app can answer honestly — specs/desktop
//            〔2026-12-13 补〕)
//   sums   → `SHA256SUMS.txt` in the standard `<sha256>  <name>` format
//
// Windows / Linux update sources are NOT produced: the built-in autoUpdater
// has no NSIS or AppImage backend in this repository (see the release
// workflow's comment). Node built-ins only.
//
//   node scripts/build-update-feed.mjs macos --version X.Y.Z[-preview.N] --zip <file>
//        [--name <asset>] --notes-file <file> --base-url <url> --out <dir>
//   node scripts/build-update-feed.mjs sums --file <a> --file <b> ... --out <file>
//
// Exit codes: 0 ok, 2 usage or file error.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseVersion } from './lib/version.mjs';

const USAGE = `usage:
  node scripts/build-update-feed.mjs macos --version X.Y.Z --zip <file> [--name <asset>]
       --notes-file <file> --base-url https://www.infinia.fyi/downloads --out <dir>
  node scripts/build-update-feed.mjs sums --file <asset> [--file <asset> ...] --out <file>

macos writes Squirrel.Mac releases.json with signed:false and the asset URL
<base-url>/<version>/<asset-name>. sums writes "<sha256>  <basename>" lines.

exit codes: 0 ok, 2 usage or file error`;

export class UsageError extends Error {}

/** Parses the subcommand's flags into `{ mode, options }`. */
export function parseArgs(argv) {
  const mode = argv[0];
  if (mode !== 'macos' && mode !== 'sums') throw new UsageError(`unknown mode ${JSON.stringify(mode ?? '')}`);
  const files = [];
  const options = { out: null };
  for (let i = 1; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    const take = () => {
      if (value === undefined || value === '') throw new UsageError(`${flag} requires an argument`);
      i++;
      return value;
    };
    if (flag === '--file') files.push(take());
    else if (flag === '--out') options.out = take();
    else if (mode === 'macos') {
      if (flag === '--version') options.version = take();
      else if (flag === '--zip') options.zip = take();
      else if (flag === '--name') options.name = take();
      else if (flag === '--notes-file') options.notesFile = take();
      else if (flag === '--base-url') options.baseUrl = take();
      else if (flag === '--pub-date') options.pubDate = take();
      else throw new UsageError(`unknown argument ${JSON.stringify(flag)}`);
    } else throw new UsageError(`unknown argument ${JSON.stringify(flag)}`);
  }
  if (mode === 'macos') {
    for (const key of ['version', 'zip', 'notesFile', 'baseUrl', 'out']) {
      if (options[key] === undefined) throw new UsageError(`macos requires --${key === 'notesFile' ? 'notes-file' : key}`);
    }
    // The release grammar (pre-release card, 2026-12-14): X.Y.Z stable or
    // X.Y.Z-preview.N developer preview — the same parse the tag gate and
    // the changelog use, so a feed can never carry an off-grammar version.
    try {
      parseVersion(options.version);
    } catch (error) {
      throw new UsageError(`--version ${error instanceof Error ? error.message : String(error)}`);
    }
    options.name = options.name ?? basename(options.zip);
    options.pubDate = options.pubDate ?? new Date().toISOString();
  } else {
    if (files.length === 0) throw new UsageError('sums requires at least one --file');
    if (options.out === null) throw new UsageError('sums requires --out');
  }
  return { mode, files, options };
}

/** Builds the Squirrel.Mac releases.json document (one entry for this release). */
export function releasesJson({ version, name, notes, baseUrl, pubDate }) {
  const feed = {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          pub_date: pubDate,
          url: `${baseUrl.replace(/\/$/, '')}/${version}/${name}`,
          notes,
          // Honest unsigned marker (specs/desktop 〔2026-12-13 补〕): the app
          // reads this and never starts the Squirrel auto-install it cannot
          // finish. A signed pipeline flips it to true in one place.
          signed: false,
        },
      },
    ],
  };
  return `${JSON.stringify(feed, null, 2)}\n`;
}

/** The standard sha256sum line for one file. */
export function sha256Line(path) {
  const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
  return `${digest}  ${basename(path)}`;
}

export function main(argv, stdout, stderr, readFile = readFileSync, writeFile = writeFileSync) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    stderr.write(`build-update-feed: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`);
    return 2;
  }
  try {
    if (parsed.mode === 'macos') {
      const { version, zip, name, baseUrl, pubDate, out } = parsed.options;
      mkdirSync(out, { recursive: true });
      const feed = releasesJson({
        version,
        name,
        notes: readFile(parsed.options.notesFile, 'utf8').trim(),
        baseUrl,
        pubDate,
      });
      const target = join(out, 'releases.json');
      writeFile(target, feed);
      stdout.write(`build-update-feed: wrote ${target} (update URL ${baseUrl}/${version}/${name})\n`);
      void zip;
    } else {
      const lines = parsed.files.map((file) => sha256Line(file));
      writeFile(parsed.options.out, `${lines.join('\n')}\n`);
      stdout.write(`build-update-feed: wrote ${parsed.options.out} (${lines.length} files)\n`);
    }
  } catch (error) {
    stderr.write(`build-update-feed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  return 0;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1].replace(/\/$/, '');
if (isMain) process.exit(main(process.argv.slice(2), process.stdout, process.stderr));
