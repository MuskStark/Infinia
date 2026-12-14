// Shared helpers of scripts/store-official.mjs (specs/store R28, 〔2026-12-13
// 补 · 付费预留〕): the official-package source scan, the manifest and
// CHANGELOG readers, the SemVer comparison and the real-CLI runner. Node
// built-ins only, same style as scripts/lib/e2e-cloud-lib.mjs.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** The package id prefix that marks an official package directory. */
export const PACKAGE_DIR_PREFIX = 'app.infinia.'

/** One official package source directory. */
export function officialPackageDirs(storeDir) {
  let entries
  try {
    entries = readdirSync(storeDir)
  } catch (error) {
    throw new Error(`cannot read the store directory ${storeDir}: ${messageOf(error)}`)
  }
  return entries
    .filter((name) => name.startsWith(PACKAGE_DIR_PREFIX))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((name) => ({ id: name, dir: join(storeDir, name) }))
    .filter((entry) => statSync(entry.dir).isDirectory())
}

/** Parses the `plugin.json` of a package directory; a problem is one Error. */
export function readManifestOf(dir) {
  const path = join(dir, 'plugin.json')
  if (!existsSync(path)) throw new Error('plugin.json is missing')
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`plugin.json is not valid JSON: ${messageOf(error)}`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('plugin.json is not a JSON object')
  }
  return parsed
}

/** SemVer `X.Y.Z` comparison: -1 when a < b, 0 when equal, 1 when a > b.
 * Numeric segments compare numerically; a malformed segment always loses to
 * a numeric one, so a malformed version never reads as "newer". */
export function compareSemver(left, right) {
  const a = String(left).split('.')
  const b = String(right).split('.')
  for (let index = 0; index < 3; index++) {
    const as = a[index] ?? ''
    const bs = b[index] ?? ''
    const av = Number.parseInt(as, 10)
    const bv = Number.parseInt(bs, 10)
    const aNum = Number.isInteger(av) && String(av) === as
    const bNum = Number.isInteger(bv) && String(bv) === bs
    if (aNum && bNum) {
      if (av !== bv) return av < bv ? -1 : 1
      continue
    }
    if (aNum !== bNum) return aNum ? 1 : -1
    if (as !== bs) return as < bs ? -1 : 1
  }
  return 0
}

/** The absolute paths the manifest declares and must ship. */
export function declaredFilesOf(manifest) {
  const declared = ['plugin.json']
  for (const skill of manifest.skills ?? []) {
    if (typeof skill?.path === 'string') declared.push(`${skill.path}/SKILL.md`)
  }
  for (const server of manifest.mcpServers ?? []) {
    if (server?.transport === 'stdio' && typeof server.command === 'string') declared.push(server.command)
  }
  return declared
}

/** The declared files missing from the package directory. */
export function missingDeclaredFiles(dir, manifest) {
  return declaredFilesOf(manifest).filter((relative) => !existsSync(join(dir, relative)))
}

/** The `## <version>` section body of a CHANGELOG.md, or null when absent. */
export function changelogNoteOf(changelogPath, version) {
  if (!existsSync(changelogPath)) return null
  const lines = readFileSync(changelogPath, 'utf8').split('\n')
  const start = lines.findIndex((line) => line.startsWith('## ') && line.slice(3).trim().startsWith(version))
  if (start === -1) return null
  const body = []
  for (let index = start + 1; index < lines.length; index++) {
    if (lines[index].startsWith('## ')) break
    body.push(lines[index])
  }
  const note = body.join('\n').trim()
  return note === '' ? null : note.slice(0, 4000)
}

/** Every `## <version>` heading version of a CHANGELOG.md, in file order. */
export function changelogVersionsOf(changelogPath) {
  if (!existsSync(changelogPath)) return []
  return readFileSync(changelogPath, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('## '))
    .map((line) => (line.slice(3).trim().split(/[\s—–-]+/)[0] ?? ''))
}

/**
 * Runs the built `infinia` CLI (`node <mainJs> <args>`) to completion.
 * Resolves with `{ code, stdout, stderr }`; never rejects on a non-zero exit
 * — the caller reports the failure.
 */
export function runInfiniaCli(mainJs, args, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mainJs, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '' },
    })
    const out = []
    const err = []
    child.stdout.on('data', (piece) => out.push(String(piece)))
    child.stderr.on('data', (piece) => err.push(String(piece)))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`infinia ${args.join(' ')} timed out after ${String(timeoutMs)}ms`))
    }, timeoutMs)
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout: out.join(''), stderr: err.join('') })
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

/** First line of an unknown error, for one-line problem reports. */
export function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
