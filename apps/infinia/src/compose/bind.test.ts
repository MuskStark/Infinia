import { describe, expect, it } from 'vitest'

import { ALLOW_REMOTE_FLAG, RemoteBindError, isLoopbackHost, resolveBindAddress } from './bind.js'

describe('isLoopbackHost', () => {
  it.each(['127.0.0.1', '127.1.2.3', 'localhost', '::1', '[::1]', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1'])(
    'accepts the loopback address %s',
    (host) => {
      expect(isLoopbackHost(host)).toBe(true)
    },
  )

  it.each([
    '0.0.0.0',
    '::',
    '[::]',
    '192.168.1.10',
    '10.0.0.2',
    '172.16.0.5',
    '::ffff:192.168.1.10',
    '100.64.0.1',
    'my-host.local',
    'example.com',
    '',
    '   ',
  ])('treats %j as non-loopback', (host) => {
    expect(isLoopbackHost(host)).toBe(false)
  })
})

describe('resolveBindAddress', () => {
  it('passes a loopback bind without the confirmation flag', () => {
    expect(resolveBindAddress('127.0.0.1', false)).toEqual({ host: '127.0.0.1', remote: false })
    expect(resolveBindAddress('[::1]', false)).toEqual({ host: '[::1]', remote: false })
  })

  it('refuses a non-loopback bind without the confirmation flag, naming the flag', () => {
    for (const host of ['0.0.0.0', '::', '192.168.1.10', 'example.com']) {
      let raised: unknown
      try {
        resolveBindAddress(host, false)
      } catch (error) {
        raised = error
      }
      expect(raised).toBeInstanceOf(RemoteBindError)
      const message = raised instanceof Error ? raised.message : ''
      expect(message).toContain(host)
      expect(message).toContain(ALLOW_REMOTE_FLAG)
    }
  })

  it('accepts a non-loopback bind once confirmed, and reports it as remote', () => {
    expect(resolveBindAddress('0.0.0.0', true)).toEqual({ host: '0.0.0.0', remote: true })
  })

  it('never reports a loopback bind as remote, even when confirmed', () => {
    expect(resolveBindAddress('127.0.0.1', true)).toEqual({ host: '127.0.0.1', remote: false })
  })
})
