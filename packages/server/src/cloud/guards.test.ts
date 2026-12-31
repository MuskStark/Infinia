import { RateLimiter } from '@infinia/v2-cloud'
import { FakeClock } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { clientIpOf, throttle } from './guards.js'
import { LOOPBACK_TRUSTED_PROXIES } from './trusted-proxies.js'

/**
 * The source-address rule (specs/account R4 补 〔2026-12-30 补 · 安全审查〕):
 * the identity every per-address budget and the audit trail key on is the
 * resolved `request.ip` — the socket peer unless the peer sits inside the
 * trusted-proxy set, whose forwarded headers may then name the client. A
 * forwarded header from anywhere else is ignored: a requester cannot rotate
 * its identity with `CF-Connecting-IP` or `X-Forwarded-For`.
 */
describe('clientIpOf', () => {
  function requestOf(headers: Record<string, string>, ip: string): Parameters<typeof clientIpOf>[0] {
    return { headers, ip } as unknown as Parameters<typeof clientIpOf>[0]
  }

  it('ignores a forged CF-Connecting-IP from a peer outside the trusted set', () => {
    expect(
      clientIpOf(
        requestOf({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1' }, '10.5.30.100'),
        LOOPBACK_TRUSTED_PROXIES,
      ),
    ).toBe('10.5.30.100')
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': '203.0.113.9' }, '203.0.113.7'), LOOPBACK_TRUSTED_PROXIES)).toBe('203.0.113.7')
  })

  it('adopts the CF-Connecting-IP when the resolved address is a trusted proxy', () => {
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1'), LOOPBACK_TRUSTED_PROXIES)).toBe('203.0.113.9')
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': '198.51.100.7' }, '::1'), LOOPBACK_TRUSTED_PROXIES)).toBe('198.51.100.7')
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': '198.51.100.7' }, '::ffff:127.0.0.1'), LOOPBACK_TRUSTED_PROXIES)).toBe('198.51.100.7')
  })

  it('falls back to the resolved address when the CDN header is malformed or absent', () => {
    expect(clientIpOf(requestOf({ 'cf-connecting-ip': 'not an address' }, '127.0.0.1'), LOOPBACK_TRUSTED_PROXIES)).toBe('127.0.0.1')
    expect(clientIpOf(requestOf({}, '127.0.0.1'), LOOPBACK_TRUSTED_PROXIES)).toBe('127.0.0.1')
  })

  it('keeps the X-Forwarded-For-resolved client over a forged CDN header', () => {
    // The trusted proxy's chain resolved to the public client: the identity is
    // the client, and a CDN header the client may have planted loses.
    expect(
      clientIpOf(
        requestOf({ 'cf-connecting-ip': '203.0.113.99', 'x-forwarded-for': '198.51.100.1' }, '198.51.100.1'),
        LOOPBACK_TRUSTED_PROXIES,
      ),
    ).toBe('198.51.100.1')
  })
})

describe('throttle', () => {
  function requestOf(headers: Record<string, string>, ip: string): Parameters<typeof throttle>[0] {
    return { headers, ip } as unknown as Parameters<typeof throttle>[0]
  }

  it('keys the budget on the trusted-rule identity', () => {
    const limiter = new RateLimiter({ token: { limit: 1, windowMs: 1000 } }, new FakeClock(0))
    const forged = requestOf({ 'cf-connecting-ip': '203.0.113.9' }, '10.5.30.100')
    throttle(forged, limiter, 'token', LOOPBACK_TRUSTED_PROXIES)
    // The forged header never became the key: the same (untrusted) peer is
    // refused, not the address it pretended to come from.
    expect(() => throttle(forged, limiter, 'token', LOOPBACK_TRUSTED_PROXIES)).toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED' }),
    )
    // The trusted peer adopting the same header is a different key entirely.
    const trusted = requestOf({ 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1')
    expect(() => throttle(trusted, limiter, 'token', LOOPBACK_TRUSTED_PROXIES)).not.toThrow()
  })

  it('separates the key part (the email of a failed sign-in) behind the identity', () => {
    const limiter = new RateLimiter({ token: { limit: 1, windowMs: 1000 } }, new FakeClock(0))
    const request = requestOf({}, '127.0.0.1')
    throttle(request, limiter, 'token', LOOPBACK_TRUSTED_PROXIES, 'a@b.co')
    throttle(request, limiter, 'token', LOOPBACK_TRUSTED_PROXIES, 'b@c.co')
    expect(() => throttle(request, limiter, 'token', LOOPBACK_TRUSTED_PROXIES, 'a@b.co')).toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED' }),
    )
    expect(() => throttle(request, limiter, 'token', LOOPBACK_TRUSTED_PROXIES, 'b@c.co')).toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED' }),
    )
  })
})
