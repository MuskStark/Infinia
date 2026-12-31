import { CLOUD_RATE_POLICIES, CloudError, type AccountService, type OAuthService, RateLimiter } from '@infinia/v2-cloud'
import { type Account, FakeClock, type SiteConfig } from '@infinia/v2-protocol'
import { afterEach, describe, expect, it } from 'vitest'

import { createCloudApp, type CloudRouteDeps } from './app.js'
import { clientIpOf } from './guards.js'
import { TrustedProxyConfigError } from './trusted-proxies.js'

/**
 * The source-address rule over the real HTTP host (specs/account R4 补
 * 〔2026-12-30 补 · 安全审查〕): `request.ip` — driven by the `trustProxy`
 * Fastify derives from the same configured list `clientIpOf` consults — is the
 * socket peer unless the peer is inside the trusted-proxy list, in which case
 * the forwarded chain (and the CDN header, for the guards' identity) names the
 * client. Requests injected from an untrusted `remoteAddress` cannot rotate
 * their identity with forwarded headers.
 */

const PUBLIC = 'https://infinia.app'
const ACCOUNT: Account = {
  id: 'acc_000000000001',
  email: 'me@example.com',
  displayName: 'Me',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: true,
  createdAt: '2026-12-12T00:00:00.000Z',
}
const ROW = {
  id: ACCOUNT.id,
  email: ACCOUNT.email,
  passwordHash: 'scrypt$32768$8$1$s$h',
  displayName: ACCOUNT.displayName,
  avatarUrl: null,
  emailVerified: true,
  isAdmin: false,
  isPublisher: true,
  createdAt: ACCOUNT.createdAt,
}
const SITE: SiteConfig = {
  name: 'Infinia',
  origin: PUBLIC,
  docsUrl: null,
  repositoryUrl: null,
  supportEmail: null,
  businessEmail: null,
  mailConfigured: false,
  release: null,
}

function services(): { accounts: AccountService; oauth: OAuthService } {
  return {
    accounts: {
      requireSession: async (token: string | null) => {
        if (token !== 'ps_session') throw new CloudError('UNAUTHORIZED', 'portal session required')
        return { account: ACCOUNT, row: ROW, digest: 'd'.repeat(64) }
      },
    } as unknown as AccountService,
    oauth: {
      accountOfAccessToken: async (token: string) => {
        if (token !== 'at_ok') throw new CloudError('UNAUTHORIZED', 'access token invalid')
        return ACCOUNT
      },
    } as unknown as OAuthService,
  }
}

function probeApp(trustedProxies: string | undefined) {
  return createCloudApp({
    accounts: services().accounts,
    oauth: services().oauth,
    store: {} as CloudRouteDeps['store'],
    entitlements: {} as CloudRouteDeps['entitlements'],
    limiter: new RateLimiter(CLOUD_RATE_POLICIES, new FakeClock(0)),
    siteConfig: SITE,
    publicUrl: PUBLIC,
    secure: true,
    ...(trustedProxies === undefined ? {} : { trustedProxies }),
    registerRoutes: (instance, deps) => {
      instance.get('/api/v1/probe', async (request) => ({
        ip: request.ip,
        client: clientIpOf(request, deps.trustedProxies),
      }))
    },
  })
}

const apps: Array<ReturnType<typeof probeApp>> = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

describe('trusted-proxy source address over HTTP', () => {
  it('ignores forwarded headers from an untrusted peer: the socket peer is the identity', async () => {
    const app = probeApp(undefined)
    apps.push(app)
    const answer = await app.inject({
      url: '/api/v1/probe',
      remoteAddress: '10.5.30.100',
      headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1' },
    })
    expect(answer.json()).toEqual({ ip: '10.5.30.100', client: '10.5.30.100' })
  })

  it('adopts the CDN header of a trusted loopback peer and keeps the chain resolution', async () => {
    const app = probeApp(undefined)
    apps.push(app)
    const cdn = await app.inject({
      url: '/api/v1/probe',
      remoteAddress: '127.0.0.1',
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    })
    expect(cdn.json()).toEqual({ ip: '127.0.0.1', client: '203.0.113.9' })
    // Behind the trusted peer the forwarded chain names the client; a
    // client-planted leftmost entry loses to the rightmost untrusted hop.
    const chain = await app.inject({
      url: '/api/v1/probe',
      remoteAddress: '127.0.0.1',
      headers: { 'cf-connecting-ip': '203.0.113.99', 'x-forwarded-for': '203.0.113.9, 198.51.100.1' },
    })
    expect(chain.json()).toEqual({ ip: '198.51.100.1', client: '198.51.100.1' })
  })

  it('follows one configured list for request.ip and the guards alike', async () => {
    const app = probeApp('10.5.30.0/24')
    apps.push(app)
    const through = await app.inject({
      url: '/api/v1/probe',
      remoteAddress: '10.5.30.7',
      headers: { 'x-forwarded-for': '203.0.113.5' },
    })
    expect(through.json()).toEqual({ ip: '203.0.113.5', client: '203.0.113.5' })
    const direct = await app.inject({
      url: '/api/v1/probe',
      remoteAddress: '203.0.113.9',
      headers: { 'x-forwarded-for': '198.51.100.1', 'cf-connecting-ip': '198.51.100.1' },
    })
    expect(direct.json()).toEqual({ ip: '203.0.113.9', client: '203.0.113.9' })
  })

  it('rejects an invalid list entry at creation with the English code and message', () => {
    expect(() => probeApp('10.0.0.0/8, oops')).toThrowError(TrustedProxyConfigError)
    let error: TrustedProxyConfigError | null = null
    try {
      probeApp('oops')
    } catch (caught) {
      error = caught as TrustedProxyConfigError
    }
    expect(error?.code).toBe('CLOUD_TRUSTED_PROXIES_INVALID')
    expect(error?.message).toContain('oops')
    expect(error?.message).toContain('INFINIA_CLOUD_TRUSTED_PROXIES')
  })
})
