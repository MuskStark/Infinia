#!/usr/bin/env node
// Stage what the cloud image needs at runtime (deploy/README.md「镜像内容」).
//
// usage: node deploy/stage-runtime.mjs <out-dir>      (run from the repo root)
//
// The runtime stage copies the result wholesale. The set of workspace packages
// is DERIVED — the transitive closure of the `workspace:` dependencies of
// apps/infinia — because a hand-kept list silently misses the next package that
// joins the monorepo: 0.1.0-alpha.2's image crashed on start with
// ERR_MODULE_NOT_FOUND for @infinia/v2-qrsync-protocol, which adapters had
// started importing after the list was written.
//
// Each package of the closure keeps its relative path (the hoisted
// node_modules/@infinia/* entries are relative symlinks into packages/), minus
// its own node_modules and build info.
import { cpSync, globSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const ENTRY = 'apps/infinia'

function fail(message) {
  process.stderr.write(`stage-runtime: ${message}\n`)
  process.exit(1)
}

const outDir = process.argv[2]
if (outDir === undefined) fail('usage: node deploy/stage-runtime.mjs <out-dir>')

const manifestOf = new Map()
for (const file of globSync('**/package.json', {
  exclude: (entry) => entry === 'node_modules' || entry === '.yarn' || entry.startsWith('.'),
})) {
  const dir = path.dirname(file)
  manifestOf.set(dir, JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')))
}
const dirOfName = new Map([...manifestOf].map(([dir, manifest]) => [manifest.name, dir]))

if (!manifestOf.has(ENTRY)) fail(`no package.json under ${ENTRY}`)

const needed = []
const seen = new Set()
const visit = (dir) => {
  if (seen.has(dir)) return
  seen.add(dir)
  needed.push(dir)
  const manifest = manifestOf.get(dir)
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    const dependency = dirOfName.get(name)
    if (dependency !== undefined) visit(dependency)
  }
}
visit(ENTRY)

const out = path.resolve(ROOT, outDir)
for (const dir of needed) {
  const source = path.join(ROOT, dir)
  if (statSync(source).isSymbolicLink()) fail(`${dir} is a symlink; refusing to follow it`)
  mkdirSync(path.join(out, dir), { recursive: true })
  cpSync(source, path.join(out, dir), {
    recursive: true,
    dereference: false,
    filter: (entry) => {
      const parts = path.relative(ROOT, entry).split(path.sep)
      return !parts.includes('node_modules') && !entry.endsWith('.tsbuildinfo')
    },
  })
}

// The closure is part of the image's reviewable content: say what went in.
process.stdout.write(`stage-runtime: ${String(needed.length)} workspace package(s): ${needed.sort().join(', ')}\n`)
