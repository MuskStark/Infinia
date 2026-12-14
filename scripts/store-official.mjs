#!/usr/bin/env node
// store-official.mjs — the official store resources pipeline (specs/store
// R28, 〔2026-12-13 补 · 付费预留〕). The repo's store/official/ directory is
// the single source of truth; this script verifies it and publishes it to a
// cloud origin through the same publisher API any third party uses.
//
//   verify                     local checks only (no network)
//   publish [--dry-run]        compare against the shelf at --origin, then
//                              build with the real `infinia package`, upload
//                              and publish each newer version
//
// Publisher credentials come from the environment (OFFICIAL_PUBLISHER_EMAIL /
// OFFICIAL_PUBLISHER_PASSWORD) and are never printed. A package already on
// the shelf at the manifest version is skipped (idempotent); a manifest
// version that is not newer than the shelf's latest is a failure — never a
// downgrade or an overwrite.
//
// Node built-ins only; exits non-zero with one line per problem.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CookieJar, expectJson, request } from './lib/e2e-cloud-lib.mjs'
import {
  changelogNoteOf,
  changelogVersionsOf,
  compareSemver,
  messageOf,
  missingDeclaredFiles,
  officialPackageDirs,
  readManifestOf,
  runInfiniaCli,
} from './lib/store-official-lib.mjs'

const DEFAULT_ORIGIN = 'https://www.infinia.fyi'
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAIN_JS = join(REPO_ROOT, 'apps', 'infinia', 'dist', 'main.js')
const DEFAULT_STORE_DIR = join(REPO_ROOT, 'store', 'official')
const API = '/api/v1'

const USAGE = `usage: node scripts/store-official.mjs <verify|publish> [options]

  verify                 every package of --store-dir passes the local checks:
                         the manifest builds with the real CLI, the id equals
                         the directory name, CHANGELOG.md has the manifest
                         version, all declared files exist.
  publish                read the shelf from --origin's public catalog; skip
                         what is already published, fail what would not be
                         newer, then build + upload + publish through the
                         same publisher API as any third party.
  --dry-run              with publish: print the plan (skip / publish x→y),
                         exit non-zero on any would-be failure, call no
                         write route.
  --origin <url>         the cloud origin (default ${DEFAULT_ORIGIN})
  --store-dir <dir>      the official store root (default store/official)
  --only <id>            limit to one package id
  --help

credentials (never printed): OFFICIAL_PUBLISHER_EMAIL, OFFICIAL_PUBLISHER_PASSWORD`

/** One structured failure: printed as its own line, drives the exit code. */
class PackageProblem extends Error {}

function fail(problem) {
  throw new PackageProblem(problem)
}

function failUsage(detail) {
  process.stderr.write(`store-official: ${detail}\n${USAGE}\n`)
  process.exit(2)
}

function parseArgs(argv) {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') return null
  const options = { command: argv[0], origin: DEFAULT_ORIGIN, storeDir: DEFAULT_STORE_DIR, only: null, dryRun: false }
  for (let index = 1; index < argv.length; index++) {
    const flag = argv[index]
    const value = argv[index + 1]
    if (flag === '--dry-run') options.dryRun = true
    else if (flag === '--origin') {
      if (value === undefined || value.startsWith('--')) failUsage('--origin requires a URL')
      options.origin = value.replace(/\/+$/, '')
      index++
    } else if (flag === '--store-dir') {
      if (value === undefined || value.startsWith('--')) failUsage('--store-dir requires a directory')
      options.storeDir = resolve(value)
      index++
    } else if (flag === '--only') {
      if (value === undefined || value.startsWith('--')) failUsage('--only requires a package id')
      options.only = value
      index++
    } else failUsage(`unknown argument ${JSON.stringify(flag)}`)
  }
  if (options.command !== 'verify' && options.command !== 'publish') {
    failUsage(`unknown command ${JSON.stringify(String(options.command))}`)
  }
  return options
}

/** The package sources behind --only; a broken manifest is its own problem. */
function packagesOf(storeDir, only) {
  const packages = []
  for (const { id, dir } of officialPackageDirs(storeDir)) {
    if (only !== null && id !== only) continue
    let manifest
    try {
      manifest = readManifestOf(dir)
    } catch (error) {
      fail(`${id}: ${messageOf(error)}`)
    }
    packages.push({ id, dir, manifest })
  }
  if (packages.length === 0) {
    fail(only === null ? `${storeDir}: no package directories` : `${only}: no such package directory`)
  }
  return packages
}

/** The verify command: every local check, one line per problem, no network. */
async function verify(options) {
  const problems = []
  let verified = 0
  for (const { id, dir, manifest } of packagesOf(options.storeDir, options.only)) {
    const local = []
    if (manifest.id !== id) local.push(`the manifest id is ${JSON.stringify(manifest.id)}, not the directory name`)
    if (typeof manifest.version !== 'string' || manifest.version === '') {
      local.push('the manifest has no version')
    } else if (!changelogVersionsOf(join(dir, 'CHANGELOG.md')).includes(manifest.version)) {
      local.push(`CHANGELOG.md has no ${manifest.version} section`)
    }
    for (const missing of missingDeclaredFiles(dir, manifest)) {
      local.push(`the declared file ${missing} is missing`)
    }
    // The real validator (specs/cli R6–R15) through the built CLI; the build
    // lands in a throwaway directory so the source tree stays untouched.
    const dist = mkdtempSync(join(tmpdir(), 'infinia-store-official-'))
    try {
      const run = await runInfiniaCli(MAIN_JS, ['build', dir, '--out', join(dist, 'dist')])
      if (run.code !== 0) {
        const diagnostic = run.stdout.split('\n').find((line) => line.includes('"level":"error"')) ?? firstLine(run.stderr)
        local.push(`the real build validation failed${diagnostic === '' ? '' : `: ${diagnostic.slice(0, 240)}`}`)
      }
    } catch (error) {
      local.push(`the CLI build could not run: ${messageOf(error)} (is apps/infinia built?)`)
    } finally {
      rmSync(dist, { recursive: true, force: true })
    }
    if (local.length === 0) verified++
    else for (const problem of local) problems.push(`${id}: ${problem}`)
  }
  for (const problem of problems) process.stderr.write(`store-official: ${problem}\n`)
  if (problems.length > 0) process.exit(1)
  process.stdout.write(`store-official: verified ${String(verified)} package(s)\n`)
}

/** The public catalog shelf at the origin (specs/store R25, plain entries). */
async function shelfOf(origin) {
  // A read, so a transport hiccup on the VM→Cloudflare→LAN path is retried.
  let answer
  try {
    answer = await expectJson('GET', `${origin}${API}/store/packages`, { expect: 200, attempts: 4 })
  } catch (error) {
    fail(`${origin}: the public catalog could not be read (${error instanceof Error ? error.message : String(error)})`)
  }
  const items = answer.json.items
  if (!Array.isArray(items)) fail(`${origin}: the public catalog did not answer a list`)
  return new Map(items.map((entry) => [entry.id, entry]))
}

/** The plan for one package against its shelf entry (R28: skip / publish / fail). */
function planOf(source, entry) {
  const version = source.manifest.version
  if (typeof version !== 'string' || version === '') fail(`${source.id}: the manifest has no version`)
  if (entry === undefined) return { action: 'create', version }
  if (entry.latest?.version === version) return { action: 'skip', version }
  if (compareSemver(version, entry.latest?.version ?? '0.0.0') <= 0) {
    fail(`${source.id}: ${version} is not newer than the shelf's latest ${String(entry.latest?.version)} — refusing to downgrade or overwrite`)
  }
  return { action: 'publish', version, from: entry.latest?.version }
}

/**
 * Signs in as the official publisher (portal cookie) from the environment.
 * The values are read only here and never printed, echoed or logged.
 */
async function publisherSession(origin) {
  const email = process.env.OFFICIAL_PUBLISHER_EMAIL?.trim() ?? ''
  const password = process.env.OFFICIAL_PUBLISHER_PASSWORD ?? ''
  if (email === '' || password === '') {
    fail('OFFICIAL_PUBLISHER_EMAIL / OFFICIAL_PUBLISHER_PASSWORD are not set; publishing needs the official publisher credentials')
  }
  const jar = new CookieJar()
  const signedIn = await expectJson('POST', `${origin}${API}/auth/sign-in`, { body: { email, password }, expect: 200 })
  jar.absorb(signedIn.headers)
  return jar
}

/** The portal-write headers of specs/account R6: cookie + the public origin. */
function portalHeaders(jar, origin) {
  return { ...(jar.header() === '' ? {} : { cookie: jar.header() }), origin }
}

function firstLine(text) {
  return (text.split('\n').find((line) => line.trim() !== '') ?? '').slice(0, 200)
}

/** Builds one package with the real `infinia package` (specs/cli R9). */
async function buildArtifact(source) {
  if (!existsSync(MAIN_JS)) fail('apps/infinia/dist/main.js is missing — build the app first')
  const dir = mkdtempSync(join(tmpdir(), 'infinia-store-official-'))
  const path = join(dir, `${source.id}-${String(source.manifest.version)}.ipk`)
  const run = await runInfiniaCli(MAIN_JS, ['package', source.dir, '--out', path])
  if (run.code !== 0) fail(`${source.id}: infinia package exited ${String(run.code)}: ${firstLine(run.stdout + run.stderr)}`)
  return { path, dir }
}

/**
 * Creates the package when new (the seed bootstrap normally did it), uploads
 * one version with its CHANGELOG note and puts the package on the shelf —
 * exactly the third-party publisher routes, no back door.
 */
async function publishOne(jar, origin, source) {
  const description = typeof source.manifest.description === 'string' ? source.manifest.description : source.id
  const name = typeof source.manifest.name === 'string' && source.manifest.name !== '' ? source.manifest.name : source.id
  const create = await request(`${origin}${API}/store/publisher/packages`, {
    method: 'POST',
    headers: { ...portalHeaders(jar, origin), 'content-type': 'application/json' },
    body: JSON.stringify({ id: source.id, name: name.slice(0, 80), summary: description.slice(0, 200), description, category: 'other' }),
  })
  const createBody = await create.json()
  const conflict = create.status === 409 && createBody?.error?.code === 'PACKAGE_CONFLICT'
  if (create.status !== 201 && !conflict) {
    fail(`${source.id}: create answered ${String(create.status)} ${firstLine(JSON.stringify(createBody))}`)
  }
  const changelog = changelogNoteOf(join(source.dir, 'CHANGELOG.md'), String(source.manifest.version))
  const artifact = await buildArtifact(source)
  const bytes = readFileSync(artifact.path)
  const upload = await request(
    `${origin}${API}/store/publisher/packages/${encodeURIComponent(source.id)}/versions?changelog=${encodeURIComponent(changelog ?? '')}`,
    {
      method: 'POST',
      headers: {
        ...portalHeaders(jar, origin),
        'content-type': 'application/octet-stream',
        'content-length': String(bytes.byteLength),
      },
      body: bytes,
    },
  )
  const uploadBody = await upload.json()
  if (upload.status !== 201) fail(`${source.id}: upload answered ${String(upload.status)} ${firstLine(JSON.stringify(uploadBody))}`)
  const shelf = await request(`${origin}${API}/store/publisher/packages/${encodeURIComponent(source.id)}/publish`, {
    method: 'POST',
    headers: portalHeaders(jar, origin),
  })
  const shelfBody = await shelf.json()
  if (shelf.status !== 200) fail(`${source.id}: publish answered ${String(shelf.status)} ${firstLine(JSON.stringify(shelfBody))}`)
  rmSync(artifact.dir, { recursive: true, force: true })
}

/** The publish command: plan per package, then execute unless --dry-run. */
async function publish(options) {
  const { origin, dryRun } = options
  const sources = packagesOf(options.storeDir, options.only)
  const shelf = await shelfOf(origin)
  const lines = []
  let failures = 0
  let jar = null
  for (const source of sources) {
    let plan
    try {
      plan = planOf(source, shelf.get(source.id))
    } catch (error) {
      if (!(error instanceof PackageProblem)) throw error
      lines.push(`${source.id}: FAILED — ${error.message}`)
      failures++
      continue
    }
    if (plan.action === 'skip') {
      lines.push(`${source.id}: skip (${plan.version} is on the shelf)`)
      continue
    }
    if (dryRun) {
      lines.push(`${source.id}: ${plan.action === 'create' ? 'create+publish' : 'publish'} ${plan.from ?? '—'}→${plan.version}`)
      continue
    }
    // Credentials load lazily: a run that only skips never asks for them.
    try {
      jar = jar ?? (await publisherSession(origin))
      await publishOne(jar, origin, source)
      lines.push(`${source.id}: published ${plan.version}`)
    } catch (error) {
      if (!(error instanceof PackageProblem)) throw error
      lines.push(`${source.id}: FAILED — ${error.message}`)
      failures++
    }
  }
  for (const line of lines) process.stdout.write(`store-official: ${line}\n`)
  if (failures > 0) process.exit(1)
  process.stdout.write(
    `store-official: ${dryRun ? 'dry run' : 'publish'} done — ${String(lines.length - failures)} ok, ${String(failures)} failed\n`,
  )
}

const options = parseArgs(process.argv.slice(2))
if (options === null) {
  process.stdout.write(`${USAGE}\n`)
} else {
  try {
    if (options.command === 'verify') await verify(options)
    else await publish(options)
  } catch (error) {
    process.stderr.write(`store-official: ${error instanceof PackageProblem ? error.message : (error instanceof Error ? error.stack ?? error.message : String(error))}\n`)
    process.exit(1)
  }
}
