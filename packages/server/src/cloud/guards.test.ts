import { describe, expect, it } from 'vitest'

import { clientIpOf } from './guards.js'


describe('clientIpOf', () => {
  function requestOf(headers: Record<string, string>, ip = '10.5.30.100'): Parameters<typeof clientIpOf>[0] {
    return { headers, ip } as unknown as Parameters<typeof clientIpOf>[0]
  }

  it('takes the address the CDN saw over the forwarded chain and the socket peer', () => {
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1, 10.5.30.100' }))).toBe('203.0.113.9')
  })

  it('ignores a malformed CDN header and falls back to the socket peer', () => {
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': 'not an address' }))).toBe('10.5.30.100')
    expect(clientIpOf(requestOf({}))).toBe('10.5.30.100')
  })
})
