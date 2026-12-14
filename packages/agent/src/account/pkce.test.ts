import { describe, expect, it } from 'vitest'

import type { ByteSource } from '@infinia/v2-protocol'

import { cancelledPageHtml, errorPageHtml, successPageHtml } from './callback-page.js'
import { makePkce, randomState } from './pkce.js'

/**
 * PKCE / state derivation and the local loopback pages (specs/account S-24
 * 「资源形状」末段 + R18). The SHA-256 vector is RFC 7636 appendix B, so the
 * challenge is checked against an independent source, not against itself.
 */

/** Deterministic ByteSource: call `n` fills bytes with `(seed(n)+i) % 256`. */
function fakeRandom(): ByteSource & { bytesOfCall(n: number): Uint8Array } {
  let calls = 0
  const fill = (count: number, seed: number): Uint8Array => {
    const out = new Uint8Array(count)
    for (let i = 0; i < count; i += 1) out[i] = (seed * 31 + i * 7) % 256
    return out
  }
  return {
    bytes(count: number): Uint8Array {
      calls += 1
      return fill(count, calls)
    },
    bytesOfCall(n: number): Uint8Array {
      return fill(32, n)
    },
  }
}

describe('makePkce (S-24 资源形状)', () => {
  // RFC 7636 appendix B: verifier "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
  // → challenge "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM" (S256).
  const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'

  it('E10: challenge is base64url(SHA-256(verifier)) — RFC 7636 appendix B vector', async () => {
    const verifierBytes = Buffer.from(RFC_VERIFIER, 'base64url')
    expect(verifierBytes.length).toBe(32)
    const pkce = await makePkce({ bytes: (count) => verifierBytes.slice(0, count) })
    expect(pkce.codeVerifier).toBe(RFC_VERIFIER)
    expect(pkce.codeChallenge).toBe(RFC_CHALLENGE)
  })

  it('verifier and state are 43-char unpadded base64url of 32 random bytes', async () => {
    const random = fakeRandom()
    const pkce = await makePkce(random)
    expect(pkce.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pkce.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pkce.codeVerifier).toBe(Buffer.from(random.bytesOfCall(1)).toString('base64url'))
    const state = randomState(random)
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(state).toBe(Buffer.from(random.bytesOfCall(2)).toString('base64url'))
    expect(state).not.toBe(pkce.codeVerifier)
  })
})

describe('loopback callback pages (S-24 R18)', () => {
  it('success, cancelled and error pages close the window; error carries the message', () => {
    expect(successPageHtml()).toContain('请返回 Infinia')
    expect(cancelledPageHtml()).toContain('已取消登录')
    const error = errorPageHtml('INVALID_GRANT')
    expect(error).toContain('INVALID_GRANT')
    for (const html of [successPageHtml(), cancelledPageHtml(), error]) {
      expect(html).toContain('window.close()')
      expect(html).toContain('<meta charset="utf-8">')
    }
  })
})
