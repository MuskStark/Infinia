#!/usr/bin/env node
/**
 * prepare-host — stages the self-contained backend host for packaging
 * (card R3.4). electron-builder ships the Electron app from this package's
 * `dist/`; the backend child process is carried separately under
 * `build/host/` and lands in `Contents/Resources/infinia-host/` via the
 * `extraResources` mapping in `electron-builder.yml`:
 *
 *   build/host/
 *     package.json      ← copied from apps/infinia (readVersion reads it)
 *     dist/main.js      ← compiled composition root (apps/infinia/dist)
 *     web/dist/         ← built web bundle (packages/web/dist)
 *     dist/app-bundles/ ← one self-contained HTML per built-in App
 *                        (packages/*-app/dist/index.html); the host resolves
 *                        them from here when it runs packaged
 *     node_modules/<…>  ← production dependency closure
 *
 * Native modules: `better-sqlite3` (the only native dependency) ships
 * N-API prebuilds for every platform in `prebuilds/`, which the Node runtime
 * embedded in Electron loads directly — no `electron-rebuild` step is needed
 * and none is run here.
 *
 * No dependencies: node:fs, node:path and node:url.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const packageDir = resolve(here, '..')
const repoDir = resolve(packageDir, '..', '..')
const stage = join(packageDir, 'build', 'host')

function fail(message) {
  process.stderr.write(`prepare-host: ${message}\n`)
  process.exit(1)
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const appDist = join(repoDir, 'apps', 'infinia', 'dist')
const webDist = join(repoDir, 'packages', 'web', 'dist')

if (!existsSync(join(appDist, 'main.js'))) {
  fail(`missing ${join(appDist, 'main.js')} — run \`corepack yarn workspace @infinia/v2-infinia run build\` first.`)
}
if (!existsSync(join(webDist, 'index.html'))) {
  fail(`missing ${join(webDist, 'index.html')} — run \`corepack yarn workspace @infinia/web run build\` first.`)
}

// --- workspace map ----------------------------------------------------------

const rootPackage = readJson(join(repoDir, 'package.json'))

/** Workspace package dirs (from the root `workspaces` globs), by package name. */
function workspaceMap() {
  const map = new Map()
  for (const glob of rootPackage.workspaces ?? []) {
    const base = glob.endsWith('/*') ? join(repoDir, glob.slice(0, -2)) : null
    if (base === null || !existsSync(base)) continue
    for (const entry of readdirSync(base)) {
      const dir = join(base, entry)
      const manifest = join(dir, 'package.json')
      if (!existsSync(manifest) || !statSync(dir).isDirectory()) continue
      const pkg = readJson(manifest)
      if (typeof pkg.name === 'string') map.set(pkg.name, dir)
    }
  }
  return map
}

const workspaces = workspaceMap()

/**
 * Resolves one dependency name to a real package directory: workspace
 * packages first (they are `workspace:*` protocol deps), then the hoisted
 * root install, then the app's own node_modules.
 */
function resolvePackage(name) {
  const workspaceDir = workspaces.get(name)
  if (workspaceDir !== undefined) return workspaceDir
  for (const candidate of [join(repoDir, 'node_modules', name), join(repoDir, 'apps', 'infinia', 'node_modules', name)]) {
    if (existsSync(candidate)) return candidate
  }
  fail(`dependency ${name} not found in the workspace or the install`)
}

function prodDependencies(pkg) {
  const deps = pkg.dependencies ?? {}
  const optional = pkg.optionalDependencies ?? {}
  return [...new Set([...Object.keys(deps), ...Object.keys(optional)])]
}

/** Dirs that are development-only weight inside a workspace package. */
const WORKSPACE_SKIP = new Set(['node_modules', 'src', '.yarn'])
/**
 * An installed package is copied as installed: some run from their `src`
 * (encoding-japanese) and Yarn nests the versions that conflict with the
 * hoisted one (htmlparser2's entities), so only the bin shims are left out.
 */
const PACKAGE_SKIP = new Set(['.bin'])

function copyPackage(sourceDir, targetDir) {
  mkdirSync(dirname(targetDir), { recursive: true })
  const skip = workspaces.has(readJson(join(sourceDir, 'package.json')).name) ? WORKSPACE_SKIP : PACKAGE_SKIP
  cpSync(sourceDir, targetDir, {
    recursive: true,
    dereference: true,
    filter: (source) => {
      const relative = source.slice(sourceDir.length)
      const firstSegment = relative.startsWith(sep) ? relative.slice(sep.length).split(sep)[0] : ''
      return !skip.has(firstSegment)
    },
  })
}

// --- stage ------------------------------------------------------------------

rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })

const appPackage = readJson(join(repoDir, 'apps', 'infinia', 'package.json'))

cpSync(appDist, join(stage, 'dist'), { recursive: true, dereference: true })
cpSync(join(repoDir, 'apps', 'infinia', 'package.json'), join(stage, 'package.json'))
cpSync(webDist, join(stage, 'web', 'dist'), { recursive: true, dereference: true })

// Built-in App bundles (2026-12-21): every `packages/<name>-app` builds one
// self-contained HTML. The host's `compose/app-bundles.ts` reads them from
// `dist/app-bundles/<name>.html` when the checkout path does not exist, which
// is the case for every packaged build — so a missing one is a broken
// release, not a warning.
const appBundleDir = join(stage, 'dist', 'app-bundles')
mkdirSync(appBundleDir, { recursive: true })
for (const entry of readdirSync(join(repoDir, 'packages')).sort()) {
  if (!entry.endsWith('-app')) continue
  const html = join(repoDir, 'packages', entry, 'dist', 'index.html')
  if (!existsSync(html)) {
    fail(`missing ${html} — run \`corepack yarn workspace @infinia/v2-${entry.slice(0, -4)}-app run build\` first.`)
  }
  cpSync(html, join(appBundleDir, `${entry.slice(0, -4)}.html`))
}

// Production closure over the app's dependencies. Workspace packages recurse
// into their own prod deps; external packages are copied verbatim from the
// install (nested node_modules included — yarn only nests bundled deps).
const copied = new Map()
const queue = prodDependencies(appPackage)
// Optional dependencies are per-OS/CPU packages (the computer-use runtimes,
// the sharp binaries): Yarn installs the ones the root `supportedArchitectures`
// asks for, so one that is absent is not staged — only a missing non-optional
// dependency is a broken install.
const optionalNames = new Set(Object.keys(appPackage.optionalDependencies ?? {}))
const skippedOptional = []
while (queue.length > 0) {
  const name = queue.shift()
  if (name === undefined || copied.has(name)) continue
  if (optionalNames.has(name) && !workspaces.has(name) && ![join(repoDir, 'node_modules', name), join(repoDir, 'apps', 'infinia', 'node_modules', name)].some(existsSync)) {
    skippedOptional.push(name)
    continue
  }
  const sourceDir = resolvePackage(name)
  const targetDir = join(stage, 'node_modules', name)
  copyPackage(sourceDir, targetDir)
  const pkg = readJson(join(sourceDir, 'package.json'))
  copied.set(name, pkg.version ?? '?')
  for (const optionalName of Object.keys(pkg.optionalDependencies ?? {})) optionalNames.add(optionalName)
  queue.push(...prodDependencies(pkg))
}

if (!existsSync(join(stage, 'node_modules', 'better-sqlite3', 'prebuilds'))) {
  fail('better-sqlite3 prebuilds missing from the staged closure — the packaged backend would not start.')
}
// The computer-use runtime of the building platform (specs/computer S-26):
// the backend loads it by OS/CPU at run time.
const computerNative = `@cherrystudio/computer-use-${process.platform === 'win32' ? 'win32' : process.platform}-${process.arch}`
if (!existsSync(join(stage, 'node_modules', computerNative))) {
  fail(`${computerNative} missing from the staged closure — the packaged backend could not start computer use.`)
}

// A small manifest for the packaged build's debugging pleasure.
const manifest = {
  stagedAt: new Date().toISOString(),
  hostEntry: 'dist/main.js',
  webBundle: 'web/dist',
  appBundles: 'dist/app-bundles',
  dependencies: Object.fromEntries([...copied.entries()].sort(([a], [b]) => a.localeCompare(b))),
  skippedOptional: skippedOptional.sort(),
}
writeFileSync(join(stage, 'staging-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

process.stdout.write(`prepare-host: staged ${copied.size} dependencies into ${stage}\n`)
if (skippedOptional.length > 0) {
  process.stdout.write(`prepare-host: optional dependencies not installed, not staged: ${skippedOptional.join(', ')}\n`)
}
