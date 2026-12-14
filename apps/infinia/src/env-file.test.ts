import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { loadEnvFileInto, repoEnvFilePath } from './env-file.js'

/**
 * The repo-root `.env` layer (specs/store R1, 〔2026-12-13 补 · 三端联调〕):
 * the file fills only variables the real environment has not set — it never
 * overrides, a missing file is a no-op, and a malformed line is skipped
 * instead of crashing the entry.
 */

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-env-file-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('loadEnvFileInto', () => {
  it('merges assignments into the given env object and returns it', () => {
    writeFileSync(
      join(tmp, '.env'),
      ['# a comment', 'INFINIA_CLOUD_URL=http://127.0.0.1:24180', 'INFINIA_CLOUD_ALLOW_PRIVATE=1', ''].join('\n'),
    )
    const env: NodeJS.ProcessEnv = {}
    expect(loadEnvFileInto(join(tmp, '.env'), env)).toBe(env)
    expect(env.INFINIA_CLOUD_URL).toBe('http://127.0.0.1:24180')
    expect(env.INFINIA_CLOUD_ALLOW_PRIVATE).toBe('1')
  })

  it('reads quoted values and `export` prefixes like process.loadEnvFile', () => {
    writeFileSync(
      join(tmp, '.env'),
      ["export INFINIA_CLOUD_STORE_KEY='{\"k_1a2b3c4d\":\"AAECAw==\"}'", 'PLAIN="double quoted"', ''].join('\n'),
    )
    const env: NodeJS.ProcessEnv = {}
    loadEnvFileInto(join(tmp, '.env'), env)
    expect(env.INFINIA_CLOUD_STORE_KEY).toBe('{"k_1a2b3c4d":"AAECAw=="}')
    expect(env.PLAIN).toBe('double quoted')
  })

  it('never overrides a variable the environment already sets', () => {
    writeFileSync(join(tmp, '.env'), 'INFINIA_CLOUD_URL=http://file.example\nOTHER=from-file\n')
    const env: NodeJS.ProcessEnv = { INFINIA_CLOUD_URL: 'http://real-environment.example' }
    loadEnvFileInto(join(tmp, '.env'), env)
    expect(env.INFINIA_CLOUD_URL).toBe('http://real-environment.example')
    expect(env.OTHER).toBe('from-file')
  })

  it('is a no-op when the file is missing', () => {
    const env: NodeJS.ProcessEnv = { KEEP: 'yes' }
    expect(loadEnvFileInto(join(tmp, 'absent.env'), env)).toBe(env)
    expect(env).toEqual({ KEEP: 'yes' })
  })

  it('drops junk lines without throwing and keeps the parseable ones', () => {
    // Lines the .env grammar cannot read as an assignment contribute nothing;
    // the grammar never raises, so neither may the loader.
    writeFileSync(
      join(tmp, '.env'),
      ['GOOD=1', 'no equals sign here', '=empty key is dropped', 'ALSO_GOOD=2', ''].join('\n'),
    )
    const env: NodeJS.ProcessEnv = {}
    loadEnvFileInto(join(tmp, '.env'), env)
    expect(Object.keys(env).sort()).toEqual(['ALSO_GOOD', 'GOOD'])
    expect(env.GOOD).toBe('1')
    expect(env.ALSO_GOOD).toBe('2')
  })

  it('never throws on arbitrary junk content', () => {
    const junk = ['\u0000\u0001binary noise', '{{{', '"unclosed multiline', '==='].join('\n')
    writeFileSync(join(tmp, '.env'), junk)
    const env: NodeJS.ProcessEnv = { STABLE: 'yes' }
    expect(() => loadEnvFileInto(join(tmp, '.env'), env)).not.toThrow()
    expect(env.STABLE).toBe('yes')
  })
})

describe('repoEnvFilePath', () => {
  it('resolves the repo-root .env from the built entry at <root>/apps/infinia/dist/main.js', () => {
    const entry = 'file:///Users/dev/work/infinia/apps/infinia/dist/main.js'
    expect(repoEnvFilePath(entry)).toBe('/Users/dev/work/infinia/.env')
  })

  it('resolves the repo-root .env from a same-depth module during tests', () => {
    // env-file.test.ts sits next to main.ts, so the fixed depth hits the same root.
    const expected = fileURLToPath(new URL('../../../.env', import.meta.url))
    expect(repoEnvFilePath(new URL('./main.ts', import.meta.url).href)).toBe(expected)
  })
})
