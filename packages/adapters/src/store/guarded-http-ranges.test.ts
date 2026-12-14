/// <reference types="node" />

import { describe, expect, it } from 'vitest'

import { isRefusedAddress } from './guarded-http.js'

/**
 * The private-address refusal table of the guarded transport (specs/store
 * R2), table-driven. 〔2026-12-13 补 · 代码审查〕: shared address space,
 * benchmarking, IETF protocol assignments, reserved and NAT64 ranges were
 * missing, so a catalog/download URL could still reach them.
 */
const REFUSED: readonly string[] = [
  // Loopback and the unspecified address.
  '127.0.0.1',
  '127.8.8.8',
  '0.0.0.0',
  '::',
  '::1',
  // RFC 1918 private networks.
  '10.0.0.1',
  '10.255.255.254',
  '172.16.0.1',
  '172.31.255.254',
  '192.168.0.1',
  '192.168.255.254',
  // Link-local and cloud metadata.
  '169.254.169.254',
  '169.254.0.1',
  'fe80::1',
  'febf::1',
  // Shared address space (RFC 6598), carrier-grade NAT.
  '100.64.0.1',
  '100.127.255.254',
  // Benchmarking (RFC 2544).
  '198.18.0.1',
  '198.19.255.254',
  // IETF protocol assignments (RFC 6890).
  '192.0.0.1',
  '192.0.0.254',
  '192.0.0.255',
  // Multicast (224/4), reserved (RFC 1112, 240/4) and "this network" (0/8).
  '224.0.0.1',
  '239.255.255.254',
  '240.0.0.1',
  '255.255.255.255',
  '0.1.2.3',
  // Unique local, site-local (deprecated fec0::/10), NAT64 of private IPv4.
  'fc00::1',
  'fd12:3456:789a::1',
  'fec0::1',
  'feff::1',
  '64:ff9b::7f00:1',
  '64:ff9b::a00:1',
  '64:ff9b::c0a8:101',
  // IPv4-mapped IPv6 is judged by its inner IPv4.
  '::ffff:127.0.0.1',
  '::ffff:10.1.2.3',
  '::ffff:100.64.0.1',
  '::ffff:192.0.0.1',
  '::ffff:240.0.0.1',
  '::ffff:169.254.169.254',
]

const PUBLIC: readonly string[] = [
  '1.1.1.1',
  '8.8.8.8',
  '100.63.255.254',
  '100.128.0.1',
  '172.15.255.254',
  '172.32.0.1',
  '192.167.255.254',
  '192.169.0.1',
  '198.17.255.254',
  '198.20.0.1',
  '192.0.1.1',
  '2606:4700:4700::1111',
  '2001:4860::1',
  '64:ff9b::808:808',
  '64:ff9b::1.1.1.1',
  'ffb0::1',
  '::ffff:8.8.8.8',
  '::ffff:100.128.0.1',
]

describe('isRefusedAddress (specs/store R2)', () => {
  it.each(REFUSED)('refuses %s', (address) => {
    expect(isRefusedAddress(address)).toBe(true)
  })

  it.each(PUBLIC)('accepts the public address %s', (address) => {
    expect(isRefusedAddress(address)).toBe(false)
  })

  it('fails closed on unparsable input', () => {
    for (const input of ['not-an-address', '', '999.1.1.1', '1.2.3', 'fe80::1%eth0', '::ffff:999.1.1.1', '1::2::3']) {
      expect(isRefusedAddress(input)).toBe(true)
    }
  })
})
