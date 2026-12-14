import { FakeClock } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { AuditLog } from './audit.js'
import { newAccountId, newDeviceId } from './ids.js'
import { createMutex } from './mutex.js'
import { CLOUD_RATE_POLICIES, RateLimiter, throttleOf } from './rate-limiter.js'
import { compareVersions, latestVersion } from './semver.js'
import { sha256Hex, sha256HexOfText } from './sha256.js'
import { base64Url, digestOf, fromBase64, isTokenShape, mintToken, secretsEqual, tokenKindOf } from './tokens.js'
import { FakeCloudStore, ScriptedBytes } from './testing.js'

const TOKEN = /^(at|rt|ps|ac|evt)_[A-Za-z0-9_-]{43}$/

describe('opaque tokens', () => {
  it('mints every kind as prefix + 43 base64url characters', () => {
    const bytes = new ScriptedBytes()
    expect(mintToken('access', bytes)).toMatch(/^at_[A-Za-z0-9_-]{43}$/)
    expect(mintToken('refresh', bytes)).toMatch(/^rt_/)
    expect(mintToken('portal', bytes)).toMatch(/^ps_/)
    expect(mintToken('code', bytes)).toMatch(/^ac_/)
    expect(mintToken('email', bytes)).toMatch(/^evt_/)
    expect(bytes.calls).toEqual([32, 32, 32, 32, 32])
  })

  it('tells the kind of a well-formed token and rejects anything else', () => {
    expect(tokenKindOf(mintToken('code', new ScriptedBytes()))).toBe('code')
    expect(tokenKindOf('xx_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).toBeNull()
    expect(tokenKindOf('at_short')).toBeNull()
    expect(isTokenShape('rt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).toBe(true)
    expect(isTokenShape('rt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')).toBe(false)
  })

  it('digests to the lowercase hex SHA-256 of the token text', async () => {
    const digest = await digestOf('rt_example')
    expect(digest).toMatch(/^[0-9a-f]{64}$/)
    expect(digest).toBe(await sha256HexOfText('rt_example'))
  })

  it('round-trips base64url and accepts standard base64', () => {
    const bytes = new Uint8Array(32).fill(0xff)
    const text = base64Url(bytes)
    expect(text).toHaveLength(43)
    expect(text).not.toMatch(/[+/=]/)
    expect(fromBase64(text)).toEqual(bytes)
    expect(fromBase64('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')).toEqual(new Uint8Array(32))
  })

  it('compares secrets by content only', () => {
    expect(secretsEqual('abc', 'abc')).toBe(true)
    expect(secretsEqual('abc', 'abd')).toBe(false)
    expect(secretsEqual('abc', 'abcd')).toBe(false)
    expect(secretsEqual('', '')).toBe(true)
  })

  it('hashes bytes with WebCrypto', async () => {
    expect(await sha256Hex(new Uint8Array([]))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('mints account and device ids in their grammars', () => {
    expect(newAccountId(new ScriptedBytes())).toMatch(/^acc_[0-9a-f]{12}$/)
    expect(newDeviceId(new ScriptedBytes())).toMatch(/^ses_[0-9a-f]{12}$/)
  })
})

describe('RateLimiter (fixed window)', () => {
  const policies = { signIn: { limit: 3, windowMs: 60_000 } }
  const clock = new FakeClock(0)
  const limiter = new RateLimiter(policies, clock)

  it('allows up to the limit, then refuses with the seconds left', () => {
    expect(limiter.hit('signIn', 'ip').allowed).toBe(true)
    expect(limiter.hit('signIn', 'ip').allowed).toBe(true)
    expect(limiter.hit('signIn', 'ip').allowed).toBe(true)
    const refused = limiter.hit('signIn', 'ip')
    expect(refused.allowed).toBe(false)
    expect(refused.retryAfterSec).toBe(60)
  })

  it('keeps keys and policies apart', () => {
    expect(limiter.hit('signIn', 'other').allowed).toBe(true)
    expect(limiter.hit('unknown-policy', 'ip').allowed).toBe(true)
    expect(limiter.peek('signIn', 'ip').allowed).toBe(false)
    expect(limiter.peek('signIn', 'other').allowed).toBe(true)
  })

  it('reopens the window once it has passed', () => {
    clock.advance(60_000)
    expect(limiter.hit('signIn', 'ip').allowed).toBe(true)
    expect(limiter.peek('signIn', 'ip').allowed).toBe(true)
  })

  it('turns a refusal into the RATE_LIMITED error and an allow into nothing', () => {
    const error = throttleOf({ allowed: false, retryAfterSec: 12 })
    expect(error?.code).toBe('RATE_LIMITED')
    expect(error?.status).toBe(429)
    expect(error?.retryAfterSec).toBe(12)
    expect(throttleOf({ allowed: true, retryAfterSec: undefined })).toBeNull()
  })

  it('ships the policies of S-24 R4 and S-12 R24', () => {
    expect(CLOUD_RATE_POLICIES.signIn).toEqual({ limit: 30, windowMs: 900_000 })
    expect(CLOUD_RATE_POLICIES.signInFailure).toEqual({ limit: 5, windowMs: 900_000 })
    expect(CLOUD_RATE_POLICIES.accountMail).toEqual({ limit: 10, windowMs: 3_600_000 })
    expect(CLOUD_RATE_POLICIES.token).toEqual({ limit: 120, windowMs: 60_000 })
    expect(CLOUD_RATE_POLICIES.storeRead).toEqual({ limit: 600, windowMs: 60_000 })
  })
})

describe('AuditLog', () => {
  it('appends in time order and reads the newest lines first', async () => {
    const store = new FakeCloudStore()
    const clock = new FakeClock(1_000)
    const audit = new AuditLog(store, clock)
    await audit.record({ action: 'sign_up', accountId: null, ip: '1.1.1.1' })
    await audit.record({ action: 'sign_in', accountId: 'acc_000000000001', ip: '1.1.1.1' })
    clock.advance(5)
    await audit.record({ action: 'sign_out', accountId: 'acc_000000000001', ip: '1.1.1.1' })
    const recent = await audit.recent(2)
    expect(recent.map((row) => row.action)).toEqual(['sign_out', 'sign_in'])
    expect(recent[0]?.at).toBe('1970-01-01T00:00:01.005Z')
    expect((await audit.recent(10)).length).toBe(3)
    // No token-shaped secret found its way into a key or a value.
    const serialized = JSON.stringify(await store.list('audit'))
    expect(serialized).not.toMatch(TOKEN)
  })
})

describe('FakeCloudStore', () => {
  it('keeps keys unique on insert, sorts lists and reports deletions', async () => {
    const store = new FakeCloudStore()
    expect(await store.insert('c', 'b', { n: 2 }, 'x')).toBe(true)
    expect(await store.insert('c', 'a', { n: 1 }, 'x')).toBe(true)
    expect(await store.insert('c', 'a', { n: 9 })).toBe(false)
    expect(await store.get('c', 'a')).toEqual({ n: 1 })
    expect((await store.list('c')).map((doc) => doc.key)).toEqual(['a', 'b'])
    expect((await store.find('c', 'x')).length).toBe(2)
    await store.put('c', 'a', { n: 3 }, 'y')
    expect((await store.find('c', 'x')).length).toBe(1)
    expect(await store.delete('c', 'a')).toBe(true)
    expect(await store.delete('c', 'a')).toBe(false)
  })
})

describe('createMutex', () => {
  it('runs queued tasks one after another and survives a failure', async () => {
    const mutex = createMutex()
    const order: string[] = []
    const first = mutex.run(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push('first')
    })
    const failing = mutex.run(async () => {
      order.push('failing')
      throw new Error('boom')
    })
    const last = mutex.run(async () => {
      order.push('last')
    })
    await expect(failing).rejects.toThrow('boom')
    await Promise.all([first, last])
    expect(order).toEqual(['first', 'failing', 'last'])
  })
})

describe('version ordering', () => {
  it('compares three segments numerically', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1)
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1)
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(latestVersion(['1.2.0', '1.9.0', '1.10.0'])).toBe('1.10.0')
    expect(latestVersion([])).toBeNull()
  })
})
