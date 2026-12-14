import { describe, expect, it } from 'vitest'

import { CliUsageError, parseCliArgs } from './cli.js'

describe('parseCliArgs — infinia serve', () => {
  it('parses every card flag', () => {
    const options = parseCliArgs([
      'serve',
      '--port',
      '3000',
      '--host',
      '0.0.0.0',
      '--data-dir',
      '/tmp/infinia-data',
      '--web',
    ])
    expect(options).toEqual({
      port: 3000,
      host: '0.0.0.0',
      dataDir: '/tmp/infinia-data',
      web: true,
    })
  })

  it('defaults to API-only serve', () => {
    expect(parseCliArgs(['serve'])).toEqual({ web: false })
  })

  it('parses --workspace as the workspace root', () => {
    expect(parseCliArgs(['serve', '--workspace', '/tmp/infinia-ws'])).toEqual({
      web: false,
      workspace: '/tmp/infinia-ws',
    })
  })

  it('treats a bare --web as serve --web', () => {
    expect(parseCliArgs(['--web'])).toEqual({ web: true })
  })

  it('keeps unknown options strict', () => {
    expect(() => parseCliArgs(['serve', '--unknown'])).toThrow(CliUsageError)
  })

  it('rejects a missing or non-serve command', () => {
    expect(() => parseCliArgs([])).toThrow(CliUsageError)
    expect(() => parseCliArgs(['start'])).toThrow(CliUsageError)
  })

  it('rejects invalid ports with usage detail', () => {
    for (const bad of ['0', '65536', 'x']) {
      expect(() => parseCliArgs(['serve', '--port', bad])).toThrow(CliUsageError)
    }
  })

  it('prints usage in every usage error', () => {
    try {
      parseCliArgs(['bogus'])
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(CliUsageError)
      expect((error as Error).message).toContain('usage: infinia serve')
    }
  })
})

describe('parseCliArgs — --allow-remote (specs/cli R3)', () => {
  it('is off unless the flag is given', () => {
    expect(parseCliArgs(['serve', '--host', '0.0.0.0'])).toEqual({ web: false, host: '0.0.0.0' })
  })

  it('parses the confirmation flag next to a non-loopback host', () => {
    expect(parseCliArgs(['serve', '--host', '0.0.0.0', '--allow-remote'])).toEqual({
      web: false,
      host: '0.0.0.0',
      allowRemote: true,
    })
    expect(parseCliArgs(['--web', '--allow-remote'])).toEqual({ web: true, allowRemote: true })
  })
})
