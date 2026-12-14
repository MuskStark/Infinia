// `infinia serve` announces where it is once listening: a developer starting
// it from a terminal or an IDE console needs the URL, the data directory and
// the workspace binding without opening the log viewer.
import { describe, expect, it } from 'vitest'

import { startupLines } from './serve.js'

describe('startupLines', () => {
  it('lists the address, data dir, workspace and web bundle', () => {
    const lines = startupLines(
      { host: '127.0.0.1', port: 24058, dataDir: '/data/infinia', workspace: '/work/proj' },
      '/repo/packages/web/dist',
    )
    expect(lines).toEqual([
      'infinia: listening on http://127.0.0.1:24058',
      'infinia: data dir /data/infinia',
      'infinia: workspace /work/proj',
      'infinia: web bundle /repo/packages/web/dist',
    ])
  })

  it('says so when there is no workspace binding and hosts no web bundle', () => {
    expect(startupLines({ host: '127.0.0.1', port: 24058, dataDir: '/d', workspace: null }, undefined)).toEqual([
      'infinia: listening on http://127.0.0.1:24058',
      'infinia: data dir /d',
      'infinia: no workspace bound (pass --workspace <dir>)',
      'infinia: API only (no web bundle; build the web app or pass --web)',
    ])
  })

  it('warns on a confirmed non-loopback bind that hosted pages carry no token', () => {
    const lines = startupLines(
      { host: '0.0.0.0', port: 24058, dataDir: '/d', workspace: null, remote: true },
      '/repo/packages/web/dist',
    )
    expect(lines.at(-1)).toBe(
      'infinia: WARNING bound to a non-loopback address; hosted pages carry no token (API only via Authorization)',
    )
    expect(
      startupLines({ host: '127.0.0.1', port: 24058, dataDir: '/d', workspace: null, remote: false }, undefined).some(
        (line) => line.includes('WARNING'),
      ),
    ).toBe(false)
  })
})
