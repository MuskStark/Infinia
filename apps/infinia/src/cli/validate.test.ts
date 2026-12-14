import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'
import { hasErrors, runValidate, validatePlugin } from './validate.js'

/**
 * The `infinia validate` rule table (spec specs/cli/SPEC.md R6/R7): every rule
 * V1–V14 is judged against one committed fixture directory under
 * `__fixtures__/`, with the exact diagnostic codes (order: manifest errors,
 * then entry/skill errors, then the trailing EMPTY_PLUGIN warn) and exit
 * codes. Fixtures are new for card R4.1.
 */

const FIXTURES = join(import.meta.dirname, '__fixtures__')

/** Expected codes per fixture: [errorCodes..., EMPTY_PLUGIN?] with levels. */
const TABLE: Array<{ dir: string; codes: Array<{ code: string; level: 'error' | 'warn' }> }> = [
  { dir: 'v1-valid', codes: [] },
  { dir: 'v1-manifest-parse', codes: [{ code: 'MANIFEST_PARSE', level: 'error' }] },
  { dir: 'v2-kind-mismatch', codes: [{ code: 'KIND_MISMATCH', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v2-kind-missing', codes: [{ code: 'KIND_MISMATCH', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v3-spec-unsupported', codes: [{ code: 'SPEC_UNSUPPORTED', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v3-spec-missing', codes: [{ code: 'SPEC_MISSING', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v4-id-prefix', codes: [{ code: 'ID_PREFIX', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v4-id-syntax', codes: [{ code: 'ID_SYNTAX', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v5-desc-too-long', codes: [{ code: 'DESC_TOO_LONG', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v5-name-empty', codes: [{ code: 'NAME_EMPTY', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v6-version-invalid', codes: [{ code: 'VERSION_INVALID', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v6-version-missing', codes: [{ code: 'VERSION_MISSING', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v7-unknown-field', codes: [{ code: 'UNKNOWN_FIELD', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v8-dup-server', codes: [{ code: 'DUP_SERVER', level: 'error' }] },
  { dir: 'v8-server-name-syntax', codes: [{ code: 'SERVER_NAME_SYNTAX', level: 'error' }] },
  { dir: 'v9-entry-missing', codes: [{ code: 'ENTRY_MISSING', level: 'error' }] },
  { dir: 'v9-entry-not-found', codes: [{ code: 'ENTRY_NOT_FOUND', level: 'error' }] },
  { dir: 'v9-url-missing', codes: [{ code: 'URL_MISSING', level: 'error' }] },
  { dir: 'v9-url-scheme', codes: [{ code: 'URL_SCHEME', level: 'error' }] },
  { dir: 'v10-skill-dir-missing', codes: [{ code: 'SKILL_DIR_MISSING', level: 'error' }] },
  { dir: 'v10-skill-manifest-invalid', codes: [{ code: 'SKILL_MANIFEST_INVALID', level: 'error' }] },
  { dir: 'v11-path-escape', codes: [{ code: 'PATH_ESCAPE', level: 'error' }] },
  { dir: 'v12-type-mismatch', codes: [{ code: 'TYPE_MISMATCH', level: 'error' }] },
  { dir: 'v12-args-type-mismatch', codes: [{ code: 'TYPE_MISMATCH', level: 'error' }] },
  { dir: 'v13-empty-plugin', codes: [{ code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v14-entry-type', codes: [{ code: 'ENTRY_TYPE', level: 'error' }] },
  // V15 — the paid-reservation access object (specs/cli V15, specs/packages
  // R20, 〔2026-12-13 补 · 付费预留〕).
  { dir: 'v15-access-valid', codes: [] },
  { dir: 'v15-access-mode', codes: [{ code: 'ACCESS_MODE', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v15-access-currency', codes: [{ code: 'ACCESS_CURRENCY', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v15-access-field', codes: [{ code: 'ACCESS_FIELD', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
  { dir: 'v15-access-free-trial', codes: [{ code: 'ACCESS_FREE_TRIAL', level: 'error' }, { code: 'EMPTY_PLUGIN', level: 'warn' }] },
]

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-validate-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('validate — V1–V15 fixture judgment table', () => {
  for (const row of TABLE) {
    it(`judges ${row.dir}`, () => {
      const diagnostics = validatePlugin(join(FIXTURES, row.dir))
      expect(diagnostics.map((d) => ({ code: d.code, level: d.level }))).toEqual(row.codes)
    })
  }
})

describe('validate — spec examples and exit codes', () => {
  it('E4: prints exactly one ok line and exits 0 on the skeleton', () => {
    const dir = join(tmp, 'plugin')
    cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
    const io = captureIo()
    expect(runValidate(['validate', dir], io)).toBe(0)
    expect(io.lines).toEqual(['ok'])
  })

  it('E5: an ID_PREFIX diagnostic points at plugin.json#id', () => {
    const diagnostics = validatePlugin(join(FIXTURES, 'v4-id-prefix'))
    expect(diagnostics[0]).toMatchObject({ path: 'plugin.json#id', code: 'ID_PREFIX' })
    expect(hasErrors(diagnostics)).toBe(true)
  })

  it('E6: ENTRY_MISSING points at plugin.json#mcpServers[0].command', () => {
    const diagnostics = validatePlugin(join(FIXTURES, 'v9-entry-missing'))
    expect(diagnostics[0]).toMatchObject({ path: 'plugin.json#mcpServers[0].command', code: 'ENTRY_MISSING' })
  })

  it('E7: DUP_SERVER points at the second mcpServers item', () => {
    const diagnostics = validatePlugin(join(FIXTURES, 'v8-dup-server'))
    expect(diagnostics[0]).toMatchObject({ path: 'plugin.json#mcpServers[1].name', code: 'DUP_SERVER' })
  })

  it('E8: PATH_ESCAPE is diagnosed without reading any file', () => {
    const diagnostics = validatePlugin(join(FIXTURES, 'v11-path-escape'))
    expect(diagnostics[0]).toMatchObject({ path: 'plugin.json#skills[0].path', code: 'PATH_ESCAPE' })
  })

  it('E10: EMPTY_PLUGIN is warn-level and exits 0 with the diagnostic on stdout', () => {
    const io = captureIo()
    expect(runValidate(['validate', join(FIXTURES, 'v13-empty-plugin')], io)).toBe(0)
    expect(io.lines).toHaveLength(1)
    const line = JSON.parse(io.lines[0] ?? '') as { level: string; code: string }
    expect(line).toMatchObject({ level: 'warn', code: 'EMPTY_PLUGIN' })
  })

  it('prints one JSON diagnostic line per finding', () => {
    const io = captureIo()
    expect(runValidate(['validate', join(FIXTURES, 'v4-id-prefix')], io)).toBe(1)
    expect(io.lines).toHaveLength(2)
    const parsed = JSON.parse(io.lines[0] ?? '') as { level: string; path: string; code: string; message: string }
    expect(parsed).toMatchObject({ level: 'error', path: 'plugin.json#id', code: 'ID_PREFIX' })
    expect(typeof parsed.message).toBe('string')
  })

  it('a missing plugin directory is a runtime error, not a diagnostic', () => {
    expect(() => runValidate(['validate', join(tmp, 'missing')], captureIo())).toThrow(/cannot read/i)
  })

  it('rejects a missing <dir> argument as a usage error', () => {
    const io = captureIo()
    expect(() => runValidate(['validate'], io)).toThrow(/directory/)
  })
})
