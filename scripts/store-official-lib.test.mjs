// store-official-lib.test.mjs — tests for the official-store pipeline helpers
// (specs/store R28, 〔2026-12-13 补 · 付费预留〕). Fixtures are self-made in
// temporary directories; no network, no real product code.

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  changelogNoteOf,
  changelogVersionsOf,
  compareSemver,
  declaredFilesOf,
  missingDeclaredFiles,
  officialPackageDirs,
  readManifestOf,
} from './lib/store-official-lib.mjs'

function makeTempRoot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'store-official-lib-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const MANIFEST = {
  kind: 'infinia-plugin',
  specVersion: 1,
  id: 'app.infinia.demo',
  name: 'Demo',
  description: 'Demo package.',
  version: '1.2.0',
  skills: [{ path: 'skills/demo' }],
}

test('compareSemver orders three-segment versions numerically and never calls a malformed one newer', () => {
  assert.equal(compareSemver('1.2.0', '1.2.0'), 0)
  assert.equal(compareSemver('1.2.1', '1.2.0'), 1)
  assert.equal(compareSemver('1.10.0', '1.9.0'), 1)
  assert.equal(compareSemver('0.9.0', '1.0.0'), -1)
  assert.equal(compareSemver('1.2', '1.2.0'), -1)
  assert.equal(compareSemver('not-a-version', '0.0.1'), -1)
})

test('officialPackageDirs lists only app.infinia.* directories sorted by name', (t) => {
  const root = makeTempRoot(t)
  mkdirSync(join(root, 'app.infinia.alpha'))
  mkdirSync(join(root, 'app.infinia.beta'))
  // A file with the prefix shape is not a package directory; README/notes are
  // not packages at all.
  writeFileSync(join(root, 'app.infinia.zeta'), 'not a dir')
  writeFileSync(join(root, 'README.md'), 'x')
  const dirs = officialPackageDirs(root)
  assert.deepEqual(dirs.map((entry) => entry.id), ['app.infinia.alpha', 'app.infinia.beta'])
})

test('readManifestOf reports missing and malformed manifests as single errors', (t) => {
  const root = makeTempRoot(t)
  const dir = join(root, 'pkg')
  mkdirSync(dir)
  assert.throws(() => readManifestOf(dir), /plugin\.json is missing/)
  writeFileSync(join(dir, 'plugin.json'), '{nope')
  assert.throws(() => readManifestOf(dir), /not valid JSON/)
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(MANIFEST))
  assert.equal(readManifestOf(dir).id, 'app.infinia.demo')
})

test('changelog sections parse and the note body is trimmed', (t) => {
  const root = makeTempRoot(t)
  const file = join(root, 'CHANGELOG.md')
  writeFileSync(
    file,
    ['# Changelog', '', '## 1.2.0 — 2026-12-13', 'First body line.', 'Second line.', '', '## 1.1.0', 'Older.'].join('\n'),
  )
  assert.deepEqual(changelogVersionsOf(file), ['1.2.0', '1.1.0'])
  assert.equal(changelogNoteOf(file, '1.2.0'), 'First body line.\nSecond line.')
  assert.equal(changelogNoteOf(file, '9.9.9'), null)
  assert.equal(changelogNoteOf(join(root, 'absent.md'), '1.0.0'), null)
})

test('declaredFilesOf collects the manifest, skill SKILL.md files and stdio entries; missing ones are named', (t) => {
  const root = makeTempRoot(t)
  const dir = join(root, 'app.infinia.demo')
  mkdirSync(join(dir, 'skills', 'demo'), { recursive: true })
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(MANIFEST))
  writeFileSync(join(dir, 'skills', 'demo', 'SKILL.md'), '---\nname: Demo\ndescription: d\n---\nb\n')
  const manifest = readManifestOf(dir)
  assert.deepEqual(declaredFilesOf(manifest), ['plugin.json', 'skills/demo/SKILL.md'])
  assert.deepEqual(missingDeclaredFiles(dir, manifest), [])
  writeFileSync(join(dir, 'skills', 'demo', 'SKILL.md'), 'replaced')
  const withServer = { ...manifest, mcpServers: [{ name: 'srv', transport: 'stdio', command: 'mcp/srv.js' }] }
  assert.deepEqual(missingDeclaredFiles(dir, withServer), ['mcp/srv.js'])
})
