#!/usr/bin/env node
// check-release-version.mjs — the release workflow's tag/version gate
// (pre-release card, 2026-12-14). Validates one release tag against the
// grammar of scripts/lib/version.mjs and, when --package is given, requires
// it to equal that package.json's version without the leading `v` (the
// desktop app's `app.getVersion()` reports that field). The publish job reads
// the same facts from --json to title the release and decide --prerelease.
//
//   node scripts/check-release-version.mjs --tag v0.1.0-preview.1 [--package <package.json>] [--json]
//   node scripts/check-release-version.mjs --version 0.1.0-preview.1 [--json]
//
// Exactly one of --tag/--version is required. Exit codes: 0 ok, 2 invalid.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseTag, parseVersion, VersionFormatError } from './lib/version.mjs';

const USAGE = `usage: node scripts/check-release-version.mjs --tag <vX.Y.Z[-preview.N|-alpha.N]> [--package <package.json>] [--json]
       node scripts/check-release-version.mjs --version <X.Y.Z[-preview.N|-alpha.N]> [--json]

Validates the release version grammar (X.Y.Z stable, X.Y.Z-preview.N
developer preview, X.Y.Z-alpha.N alpha). With --package, the tag (without the leading v) must
equal that package.json's version — the desktop release gate. --json prints
{"tag","version","channel","preview"} for callers that render titles.

exit codes: 0 ok, 2 invalid input or version mismatch`;

export function parseArgs(argv) {
  let tag = null;
  let version = null;
  let pkg = null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    const take = () => {
      if (value === undefined || value === '') throw new VersionFormatError(`${flag} requires an argument`);
      i++;
      return value;
    };
    if (flag === '--tag') tag = take();
    else if (flag === '--version') version = take();
    else if (flag === '--package') pkg = take();
    else if (flag === '--json') json = true;
    else throw new VersionFormatError(`unknown argument ${JSON.stringify(flag)}`);
  }
  if ((tag === null) === (version === null)) {
    throw new VersionFormatError('give exactly one of --tag <v…> or --version <…>');
  }
  return { tag, version, pkg, json };
}

export function run(args, readFile = readFileSync) {
  const parsed = args.tag !== null ? parseTag(args.tag) : parseVersion(args.version);
  if (args.pkg !== null) {
    if (args.tag === null) throw new VersionFormatError('--package works with --tag only (a tag names a release; a bare version does not)');
    const manifest = JSON.parse(readFile(args.pkg, 'utf8'));
    if (manifest.version !== parsed.version) {
      throw new VersionFormatError(
        `tag ${args.tag} != ${args.pkg} version ${JSON.stringify(manifest.version)} — bump the package version in the release commit first`,
      );
    }
  }
  return parsed;
}

export function main(argv, stdout, stderr, readFile = readFileSync) {
  let args;
  let parsed;
  try {
    args = parseArgs(argv);
    parsed = run(args, readFile);
  } catch (error) {
    const message = error instanceof VersionFormatError ? error.message : error instanceof SyntaxError ? `cannot read ${args?.pkg ?? 'package file'}: ${error.message}` : error instanceof Error ? error.message : String(error);
    stderr.write(`check-release-version: ${message}\n`);
    return 2;
  }
  if (args.json) {
    stdout.write(`${JSON.stringify({ tag: parsed.tag, version: parsed.version, channel: parsed.channel, preview: parsed.preview })}\n`);
  } else {
    const kind =
      parsed.preview === null
        ? 'stable release'
        : `${parsed.channel === 'alpha' ? 'an alpha' : 'a developer preview'} ${String(parsed.preview)}`;
    const name = parsed.tag ?? parsed.version
    stdout.write(`check-release-version: ${name} is ${kind} (version ${parsed.version})\n`);
  }
  return 0;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1].replace(/\/$/, '');
if (isMain) process.exit(main(process.argv.slice(2), process.stdout, process.stderr));
