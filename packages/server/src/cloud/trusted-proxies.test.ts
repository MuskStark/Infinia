import { describe, expect, it } from 'vitest'

import {
  LOOPBACK_TRUSTED_PROXIES,
  PRIVATE_TRUSTED_PROXIES,
  TrustedProxyConfigError,
  parseTrustedProxies,
} from './trusted-proxies.js'

/**
 * The trusted-proxy configuration (specs/account R4 补 〔2026-12-30 补 ·
 * 安全审查〕): a comma-separated IP/CIDR list, loopback-only by default,
 * validated at startup — an invalid entry is an English code+message refusal,
 * never a silently weaker trust set.
 */
describe('parseTrustedProxies', () => {
  it('defaults to the loopback ranges when nothing (or blank) is configured', () => {
    expect(parseTrustedProxies(undefined).ranges).toEqual(['127.0.0.0/8', '::1/128'])
    expect(parseTrustedProxies('').ranges).toEqual(['127.0.0.0/8', '::1/128'])
    expect(parseTrustedProxies('  ').ranges).toEqual(['127.0.0.0/8', '::1/128'])
    expect(parseTrustedProxies(' , ').ranges).toEqual(['127.0.0.0/8', '::1/128'])
  })

  it('matches the loopback set and nothing beyond it', () => {
    expect(LOOPBACK_TRUSTED_PROXIES.contains('127.0.0.1')).toBe(true)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('127.8.30.200')).toBe(true)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('::1')).toBe(true)
    // An IPv4 peer can surface as an IPv4-mapped IPv6 address.
    expect(LOOPBACK_TRUSTED_PROXIES.contains('::ffff:127.0.0.1')).toBe(true)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('::ffff:203.0.113.9')).toBe(false)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('10.5.30.100')).toBe(false)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('172.28.0.9')).toBe(false)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('fd12::1')).toBe(false)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('')).toBe(false)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('not an address')).toBe(false)
    expect(LOOPBACK_TRUSTED_PROXIES.contains('127.0.0.1/8')).toBe(false)
  })

  it('takes a bare IP as the single-address /32 or /128 range', () => {
    const proxies = parseTrustedProxies('10.5.30.5')
    expect(proxies.ranges).toEqual(['10.5.30.5/32'])
    expect(proxies.contains('10.5.30.5')).toBe(true)
    expect(proxies.contains('10.5.30.6')).toBe(false)
    const single6 = parseTrustedProxies('::1')
    expect(single6.ranges).toEqual(['::1/128'])
    expect(single6.contains('::1')).toBe(true)
    expect(single6.contains('::2')).toBe(false)
  })

  it('matches v4 and v6 CIDR ranges, tolerating spaces and empty segments', () => {
    const proxies = parseTrustedProxies(' 172.28.0.0/16 , , 10.5.30.5/32 , fd00::/8 ')
    expect(proxies.contains('172.28.0.9')).toBe(true)
    expect(proxies.contains('172.29.0.1')).toBe(false)
    expect(proxies.contains('10.5.30.5')).toBe(true)
    expect(proxies.contains('10.5.30.100')).toBe(false)
    expect(proxies.contains('10.5.31.0')).toBe(false)
    expect(proxies.contains('fd12:3456::1')).toBe(true)
    expect(proxies.contains('fe80::1')).toBe(false)
  })

  it('reads an IPv4-mapped IPv6 range as its IPv4 subnet', () => {
    const proxies = parseTrustedProxies('::ffff:10.0.0.0/104')
    expect(proxies.ranges).toEqual(['10.0.0.0/8'])
    expect(proxies.contains('::ffff:10.0.0.5')).toBe(true)
    expect(proxies.contains('10.0.0.5')).toBe(true)
    expect(proxies.contains('10.1.0.1')).toBe(true)
    expect(proxies.contains('11.0.0.1')).toBe(false)
    expect(proxies.contains('fd12::1')).toBe(false)
  })

  it('rejects an invalid entry with the English code and message naming it', () => {
    for (const value of ['nope', '999.1.2.3', '1.2.3', 'a::b::c', '10.0.0.0/33', '::1/129', '10.0.0.0/x', '10.0.0.0/8/9']) {
      let error: TrustedProxyConfigError | null = null
      try {
        parseTrustedProxies(`10.0.0.0/8, ${value}`)
      } catch (caught) {
        error = caught as TrustedProxyConfigError
      }
      expect(error, value).toBeInstanceOf(TrustedProxyConfigError)
      expect(error?.code).toBe('CLOUD_TRUSTED_PROXIES_INVALID')
      expect(error?.message).toContain(value)
      expect(error?.message).toContain('INFINIA_CLOUD_TRUSTED_PROXIES')
    }
  })

  it('rejects a prefix with a sign or a stray decimal point', () => {
    for (const value of ['10.0.0.0/+8', '10.0.0.0/8.0', '10.0.0.0/ 8']) {
      expect(() => parseTrustedProxies(value), value).toThrowError(TrustedProxyConfigError)
    }
  })

  it('keeps the legacy private-network set (the `--trust-proxy` shorthand) loopback-only at its edges', () => {
    expect(PRIVATE_TRUSTED_PROXIES.contains('127.0.0.1')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('10.5.30.100')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('172.28.0.9')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('192.168.1.7')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('169.254.10.10')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('fe80::1')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('fd00::1')).toBe(true)
    expect(PRIVATE_TRUSTED_PROXIES.contains('203.0.113.9')).toBe(false)
    expect(PRIVATE_TRUSTED_PROXIES.contains('8.8.8.8')).toBe(false)
    expect(PRIVATE_TRUSTED_PROXIES.ranges.length).toBeGreaterThanOrEqual(7)
  })
})
