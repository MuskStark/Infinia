import { createHash } from 'node:crypto'

import {
  AccountService,
  AuditLog,
  CLOUD_RATE_POLICIES,
  CatalogIssuer,
  CloudError,
  createMutex,
  EntitlementService,
  FakeCloudStore,
  FakeMailer,
  FakePasswordHasher,
  OAuthService,
  PublisherStoreService,
  RateLimiter,
  ScriptedBytes,
} from '@infinia/v2-cloud'
import {
  FakeClock,
  type BlobStore,
  OAuthRedirectSchema,
  type PackageAccess,
  type PackageInspection,
  type PackageInspector,
  type Permission,
  type PluginManifest,
  type Signer,
  type SiteConfig,
  TokenSetSchema,
  type TokenSet,
} from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyRequest } from 'fastify'

import { createCloudApp } from '../app.js'
import { PORTAL_COOKIE } from '../cookies.js'
import { registerCloudRoutes } from './index.js'

/**
 * Small tools shared by the cloud route groups (card R10.15/R10.16): the
 * conditional-request matcher and the byte hash of the download route, plus —
 * clearly separated below — the fake-backed harness the route tests build
 * their apps from (every test walks the real services, only the ports are
 * fakes from `@infinia/v2-cloud`).
 */

/** An `If-None-Match` list containing the etag (or the `*` wildcard). */
export function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false
  for (const candidate of header.split(',')) {
    const token = candidate.trim()
    if (token === '*' || token === etag) return true
  }
  return false
}

/** Lowercase hex SHA-256 over `bytes` — the download route's integrity header (R18). */
export function sha256HexOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Structural view of a zod parse failure — this package does not import zod,
 * protocol schemas are used through their `safeParse` results only.
 */
interface SchemaFailureLike {
  issues: readonly { path: readonly PropertyKey[]; keys?: readonly PropertyKey[] }[]
}

/** The first offending field of a failed body parse; `body` when the failure carries none. */
function firstBodyPath(failure: SchemaFailureLike): string {
  const issue = failure.issues[0]
  if (issue === undefined) return 'body'
  const segment = issue.path[0]
  if (segment !== undefined) return String(segment)
  const unknownKey = issue.keys?.[0]
  return unknownKey !== undefined ? String(unknownKey) : 'body'
}

/** 400 INVALID_BODY whose `details.path` names the offending field. */
export function invalidCloudBody(failure: SchemaFailureLike): CloudError {
  return new CloudError('INVALID_BODY', 'the request body does not match the schema', {
    details: { path: firstBodyPath(failure) },
  })
}

/** The longest value a query parameter of the public store routes may carry. */
const MAX_QUERY_PARAM_CHARS = 200

/** One optional query parameter; a longer value is refused (specs/store「云端」表). */
export function queryParamOf(query: Record<string, unknown>, field: string): string | undefined {
  const value = query[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > MAX_QUERY_PARAM_CHARS) {
    throw new CloudError('INVALID_QUERY', `query parameter '${field}' must be a string of at most ${MAX_QUERY_PARAM_CHARS} characters`, {
      details: { path: field },
    })
  }
  return value
}

/** The media type the version-upload route accepts (specs/store「云端」表). */
export const PACKAGE_MEDIA_TYPE = 'application/octet-stream'

/**
 * 〔2026-12-29 补 · 安全审查〕(specs/account R4 补): the pre-auth body cap.
 * The instance-level limit is the 20 MiB package upload (specs/store R21);
 * the anonymous auth routes inherit it unless each carries this route-scoped
 * `bodyLimit` — an unbudgeted 20 MiB parse in front of a per-IP throttle is
 * free amplification. Schema limits keep every real auth body far below it.
 */
export const AUTH_BODY_LIMIT_BYTES = 64 * 1024

/**
 * Route-level `preParsing` guard of the upload route: it runs before the body
 * is parsed, so a wrong `Content-Type` reads as the card's 400 INVALID_BODY
 * (the host maps no code for Fastify's own 415) instead of a transport error.
 */
export function requirePackageMediaType(request: FastifyRequest): void {
  const header = request.headers['content-type']
  const mediaType = header === undefined ? undefined : header.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== PACKAGE_MEDIA_TYPE) {
    throw new CloudError('INVALID_BODY', `the package bytes must be sent with Content-Type ${PACKAGE_MEDIA_TYPE}`)
  }
}

/** The parsed upload body as bytes; a non-buffer body reaches the same 400 as a wrong media type. */
export function packageBytesOf(request: FastifyRequest): Buffer {
  if (!(request.body instanceof Buffer)) {
    throw new CloudError('INVALID_BODY', `the package bytes must be sent with Content-Type ${PACKAGE_MEDIA_TYPE}`)
  }
  return request.body
}

/**
 * `changelog` query parameter of the upload route; absent reads as `null`
 * (specs/store R21). The field limit of specs/store (`changelog` ≤ 4000) is
 * enforced here: the stored row is validated against the same limit on every
 * later read, so an over-long value would turn the package into a permanent
 * 404.
 */
const CHANGELOG_MAX_CHARS = 4000

export function changelogParamOf(request: FastifyRequest): string | null {
  const value = (request.query as Record<string, unknown>)['changelog']
  if (value === undefined) return null
  if (typeof value !== 'string' || value.length > CHANGELOG_MAX_CHARS) {
    throw new CloudError('INVALID_QUERY', `query parameter 'changelog' must be a string of at most ${CHANGELOG_MAX_CHARS} characters`, {
      details: { path: 'changelog' },
    })
  }
  return value
}

// --- test support -----------------------------------------------------------
// Everything below serves `routes/*.test.ts` only; it never runs in production.

/** In-memory `BlobStore` over a map — where uploaded package bytes land. */
export class FakeBlobStore implements BlobStore {
  private readonly blobs = new Map<string, Uint8Array>()

  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.blobs.set(key, bytes)
  }

  async get(key: string): Promise<Uint8Array | null> {
    return this.blobs.get(key) ?? null
  }

  async delete(key: string): Promise<boolean> {
    return this.blobs.delete(key)
  }

  /** Test helper: every stored key, sorted. */
  keys(): string[] {
    return [...this.blobs.keys()].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  }
}

/** What a scripted inspection reports about one upload. */
export interface InspectionPlan {
  id: string
  version: string
  name?: string
  permissions?: Permission[]
  /** MCP servers and skills the manifest carries; the derived permission default follows them. */
  servers?: number
  skills?: number
  /** The paid reservation on the manifest (specs/store R26). */
  access?: PackageAccess
}

/**
 * Scriptable stand-in for the `PackageInspector` port (specs/packages「检視」):
 * each upload consumes one queued plan (or refusal); the SHA-256 and the size
 * are computed from the actual bytes, so a catalog entry matches what was
 * uploaded.
 */
export class ScriptedInspector {
  readonly calls: Uint8Array[] = []
  private readonly queue: Array<InspectionPlan | { reason: string }> = []

  /** Queues the inspection of a well-formed package with the given manifest fields. */
  enqueue(plan: InspectionPlan): void {
    this.queue.push(plan)
  }

  /** Queues a refusal with `reason` (one of the protocol `PackageInvalidReasons`). */
  enqueueInvalid(reason: string): void {
    this.queue.push({ reason })
  }

  /** The `PackageInspector` port handed to the store service. */
  readonly run: PackageInspector = async (bytes: Uint8Array): Promise<PackageInspection> => {
    this.calls.push(bytes)
    const next = this.queue.shift()
    if (next !== undefined && 'reason' in next) {
      throw Object.assign(new Error(`the package is invalid: ${next.reason}`), { code: 'PACKAGE_INVALID', reason: next.reason })
    }
    if (next === undefined) throw this.invalid('ARCHIVE')
    return inspectionOf(next, sha256HexOf(bytes), bytes.byteLength)
  }

  private invalid(reason: string): Error {
    return Object.assign(new Error(`the package is invalid: ${reason}`), { code: 'PACKAGE_INVALID', reason })
  }
}

/** Builds the `PackageInspection` a queued plan resolves to for the given bytes. */
function inspectionOf(plan: InspectionPlan, sha256: string, size: number): PackageInspection {
  const servers = plan.servers ?? 0
  const skills = plan.skills ?? 0
  const manifest: PluginManifest = {
    kind: 'infinia-plugin',
    specVersion: 1,
    id: plan.id,
    name: plan.name ?? 'Doc Tools',
    description: 'Docs.',
    version: plan.version,
    ...(servers > 0
      ? {
          mcpServers: Array.from({ length: servers }, (_unused, index) => ({
            name: `server-${index}`,
            transport: 'stdio' as const,
            command: 'node',
          })),
        }
      : {}),
    ...(skills > 0 ? { skills: Array.from({ length: skills }, (_unused, index) => ({ path: `skills/skill-${index}/SKILL.md` })) } : {}),
    ...(plan.access !== undefined ? { access: plan.access } : {}),
  }
  const permissions = plan.permissions ?? (servers > 0 ? (['exec', 'network'] as const) : (['exec'] as const))
  return {
    manifest,
    sha256,
    size,
    permissions: [...permissions],
    servers: Array.from({ length: servers }, (_unused, index) => ({ id: `srv-${index}`, name: `server-${index}`, transport: 'stdio' as const })),
    skills: Array.from({ length: skills }, (_unused, index) => `skill-${index}`),
  }
}

/** The public address every harness deploys with (the tests' `Origin` too). */
export const CLOUD_PUBLIC_URL = 'https://infinia.app'

/** One source address the harness's requests come from. */
export const CLOUD_REQUEST_IP = '203.0.113.7'

/** What the harness hands back: the real services wired into one cloud app. */
export interface CloudHarness {
  app: FastifyInstance
  accounts: AccountService
  oauth: OAuthService
  /** The publisher store service (`deps.store` of the routes). */
  publishing: PublisherStoreService
  /** The paid-download entitlements (`deps.entitlements`, specs/store R27). */
  entitlements: EntitlementService
  /** The document store under everything — for storage-level assertions. */
  store: FakeCloudStore
  blobs: FakeBlobStore
  mailer: FakeMailer
  clock: FakeClock
  limiter: RateLimiter
  audit: AuditLog
  inspector: ScriptedInspector
  bytes: ScriptedBytes
  publicUrl: string
  secure: boolean
  close(): Promise<void>
}

/**
 * Builds one cloud app over the real `@infinia/v2-cloud` services with every
 * port faked: an in-memory store, a capture mailer, a fast hasher, scripted
 * bytes, a fake clock, the real fixed-window limiter, a stub signer and the
 * scripted package inspector. Mail counts as configured unless asked not to.
 */
export function cloudHarness(
  options: { mailConfigured?: boolean; publicUrl?: string; secure?: boolean; downloadsDir?: string; staticDir?: string; releaseVersion?: string } = {},
): CloudHarness {
  const publicUrl = options.publicUrl ?? CLOUD_PUBLIC_URL
  const secure = options.secure ?? true
  const mailConfigured = options.mailConfigured ?? true
  const store = new FakeCloudStore()
  const hasher = new FakePasswordHasher()
  const mailer = new FakeMailer()
  mailer.configured = mailConfigured
  const bytes = new ScriptedBytes()
  const clock = new FakeClock(1_765_000_000_000)
  const limiter = new RateLimiter({ ...CLOUD_RATE_POLICIES }, clock)
  const audit = new AuditLog(store, clock)
  const mutex = createMutex()
  const signer: Signer = { keyId: 'k_00000001', sign: async () => 'dGVzdC1zaWduYXR1cmU' }
  const blobs = new FakeBlobStore()
  const inspector = new ScriptedInspector()
  const accounts = new AccountService({
    store,
    hasher,
    mailer,
    bytes,
    limiter,
    audit,
    clock,
    mutex,
    publicUrl,
  })
  const oauth = new OAuthService({ store, bytes, limiter, audit, clock, mutex })
  const issuer = new CatalogIssuer({ store, signer, clock, mutex })
  const entitlements = new EntitlementService({ store, clock, mutex })
  const publishing = new PublisherStoreService({
    store,
    blobs,
    issuer,
    inspect: inspector.run,
    entitlements,
    clock,
    mutex,
  })
  const siteConfig: SiteConfig = {
    name: 'Infinia',
    origin: publicUrl,
    docsUrl: null,
    repositoryUrl: null,
    supportEmail: null,
    businessEmail: null,
    mailConfigured,
    release:
      options.releaseVersion === undefined
        ? null
        : { version: options.releaseVersion, publishedAt: '2026-01-01T00:00:00Z', assets: [] },
  }
  const app = createCloudApp({
    accounts,
    oauth,
    store: publishing,
    entitlements,
    limiter,
    siteConfig,
    ...(options.downloadsDir === undefined ? {} : { downloadsDir: options.downloadsDir }),
    ...(options.staticDir === undefined ? {} : { staticDir: options.staticDir }),
    publicUrl,
    secure,
    registerRoutes: registerCloudRoutes,
  })
  return {
    app,
    accounts,
    oauth,
    publishing,
    entitlements,
    store,
    blobs,
    mailer,
    clock,
    limiter,
    audit,
    inspector,
    bytes,
    publicUrl,
    secure,
    close: () => app.close(),
  }
}

/** Distinctive bytes for one uploaded package (the tests' `.ipk` content). */
export function packageBytes(seed: number): Uint8Array {
  const bytes = new Uint8Array(32)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = (seed + index * 7) % 251
  return bytes
}

/** One `app.inject` answer, for the response-reading helpers below. */
export type InjectResponse = Awaited<ReturnType<FastifyInstance['inject']>>

/**
 * The `infinia_portal` value a response set — a fresh token after sign-up /
 * sign-in, `''` when the response cleared the cookie (sign-out) or set none.
 */
export function portalCookieOf(response: InjectResponse): string {
  const header = response.headers['set-cookie']
  const lines = Array.isArray(header) ? header : header !== undefined ? [header] : []
  for (const line of lines) {
    if (!line.startsWith(`${PORTAL_COOKIE}=`)) continue
    const value = line.slice(PORTAL_COOKIE.length + 1).split(';', 1)[0]
    if (value !== undefined) return value
  }
  return ''
}

/** The loopback callback the tests authorize against (R7's shape). */
export const LOOPBACK_REDIRECT = 'http://127.0.0.1:52341/account/callback'

/** Fixed PKCE verifier (43–128 base64url characters) the tests exchange with. */
export const PKCE_VERIFIER = 'infinia-desktop-code-verifier-0123456789abcdefghij'

/** The S256 challenge of a verifier (RFC 7636): base64url of its SHA-256. */
export function pkceChallengeOf(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

/** `true` when an opaque token body (`at_`/`rt_`/`ps_`) appears in `text` (specs/account R17). */
export function leaksToken(text: string): boolean {
  return /(?:at|rt|ps)_[A-Za-z0-9_-]{10,}/.test(text)
}

/**
 * Walks consent and exchange over HTTP for a signed-in portal session and
 * returns the device session's token set (specs/account E10's drive).
 */
export async function exchangeAuthorization(
  harness: CloudHarness,
  portalCookie: string,
  deviceName = 'Infinia · macOS',
): Promise<TokenSet> {
  const state = 's'.repeat(43)
  const authorize = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/oauth/authorize',
    headers: { cookie: `${PORTAL_COOKIE}=${portalCookie}`, origin: harness.publicUrl },
    payload: { redirectUri: LOOPBACK_REDIRECT, codeChallenge: pkceChallengeOf(PKCE_VERIFIER), state },
  })
  if (authorize.statusCode !== 200) throw new Error(`authorize failed: ${authorize.statusCode} ${authorize.body}`)
  const redirectTo = OAuthRedirectSchema.parse(authorize.json()).redirectTo
  const code = new URL(redirectTo).searchParams.get('code')
  if (code === null) throw new Error('the redirect carried no authorization code')
  const exchanged = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/oauth/token',
    payload: { grantType: 'authorization_code', code, codeVerifier: PKCE_VERIFIER, redirectUri: LOOPBACK_REDIRECT, deviceName },
  })
  if (exchanged.statusCode !== 200) throw new Error(`token exchange failed: ${exchanged.statusCode} ${exchanged.body}`)
  return TokenSetSchema.parse(exchanged.json())
}

/**
 * Arranges one published package through the real services (a test's Given):
 * signs the owner up, enrols them as a publisher, creates the package, uploads
 * one version from `plan` and puts it on the shelf. Returns the upload.
 */
export async function seedPublishedPackage(
  harness: CloudHarness,
  plan: InspectionPlan,
  ownerEmail = 'dev@example.com',
): Promise<{ bytes: Uint8Array; changelog: string | null }> {
  const session = await harness.accounts.signUp({ body: { email: ownerEmail, password: 'correct horse' }, ip: CLOUD_REQUEST_IP })
  await harness.accounts.enrolPublisher(session.portalToken)
  await harness.publishing.createPackage({
    accountId: session.account.id,
    body: { id: plan.id, name: plan.name ?? 'Doc Tools', summary: 'Docs.', description: '# Doc Tools', category: 'productivity' },
  })
  const bytes = packageBytes(plan.id.length)
  harness.inspector.enqueue(plan)
  const version = await harness.publishing.uploadVersion({ accountId: session.account.id, packageId: plan.id, bytes, changelog: null })
  await harness.publishing.publish(session.account.id, plan.id)
  return { bytes, changelog: version.changelog }
}
