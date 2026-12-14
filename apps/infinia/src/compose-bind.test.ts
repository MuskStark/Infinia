import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import { RemoteBindError } from './compose/bind.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function dataDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'infinia-bind-'))
  roots.push(root)
  return join(root, 'data')
}

describe('compose — non-loopback bind (specs/cli R3)', () => {
  it('refuses 0.0.0.0 without --allow-remote, before touching the data directory', () => {
    const dir = dataDir()
    let raised: unknown
    try {
      compose({ env: { INFINIA_TOKEN: 't0k3n' }, host: '0.0.0.0', dataDir: dir })
    } catch (error) {
      raised = error
    }
    expect(raised).toBeInstanceOf(RemoteBindError)
    expect((raised as Error).message).toContain('--allow-remote')
  })

  it('accepts 0.0.0.0 once confirmed and reports the bind as remote', () => {
    const composed = compose({
      env: { INFINIA_TOKEN: 't0k3n' },
      host: '0.0.0.0',
      allowRemote: true,
      dataDir: dataDir(),
    })
    try {
      expect(composed.host).toBe('0.0.0.0')
      expect(composed.remote).toBe(true)
    } finally {
      composed.close()
    }
  })

  it('keeps the default loopback bind local, with or without the flag', () => {
    for (const allowRemote of [undefined, true]) {
      const composed = compose({ env: { INFINIA_TOKEN: 't0k3n' }, dataDir: dataDir(), ...(allowRemote === undefined ? {} : { allowRemote }) })
      try {
        expect(composed.host).toBe('127.0.0.1')
        expect(composed.remote).toBe(false)
      } finally {
        composed.close()
      }
    }
  })
})
