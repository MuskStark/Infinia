/// <reference types="node" />

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { createCloudApp, registerCloudRoutes } from '@infinia/v2-server'
import { PRIVATE_TRUSTED_PROXIES, parseTrustedProxies } from '@infinia/v2-server'
import { createLogMailer, createSmtpMailer } from '@infinia/v2-adapters'
import { SiteConfigSchema, SiteReleaseSchema } from '@infinia/v2-protocol'
import type { SiteConfig, SiteRelease } from '@infinia/v2-protocol'

import type { CliIo } from '../cli/serve.js'
import { readVersion } from '../compose/app-info.js'
import { routeInternalErrorsTo } from '../compose/server-bridge.js'

import {
  CloudUsageError,
  dataDirOption,
  emailOption,
  httpsUrlOption,
  mailOption,
  originOption,
  parseCloudArgs,
  portOption,
  stringOption,
  trustProxyOption,
} from './args.js'
import { isLoopbackHost } from '../compose/bind.js'
import { cloudServeLogger, openCloudContext, unconfiguredMailer } from './context.js'
import { readStoreKeyPublic } from './keys.js'

/**
 * `infinia cloud serve` (card R10.20, spec specs/cli/SPEC.md R14, example
 * E17): wires the cloud context once, hosts the official site when its build
 * is given, listens and prints the two startup lines — the address and the
 * store's public key. SIGINT closes the listener and the store and exits 0.
 */

/** The parsed `cloud serve` command line with its environment defaults. */
interface CloudServeArgs {
  port: number
  host: string
  dataDir: string
  origin: string
  webDir: string | undefined
  mail: ReturnType<typeof mailOption>
  releasesFile: string | undefined
  docsUrl: string | null
  repositoryUrl: string | null
  supportEmail: string | null
  businessEmail: string | null
  /**
   * The trusted-proxy list handed to the host (specs/account R4 补 〔2026-12-30
   * 补 · 安全审查〕); `undefined` = the host's loopback-only default.
   */
  trustedProxies: string | undefined
  /** `--allow-unverified`: confirms a remote bind without mail (R13 补). */
  allowUnverified: boolean
}

/** The `--releases` file format (specs/website「接口」): assets keyed by platform. */
interface ReleasesFile {
  version?: unknown
  publishedAt?: unknown
  assets?: Record<string, unknown>
}

function parseServeArgs(argv: readonly string[], env: NodeJS.ProcessEnv): CloudServeArgs {
  const parsed = parseCloudArgs(
    argv,
    {
      port: { type: 'string' },
      host: { type: 'string' },
      'data-dir': { type: 'string' },
      origin: { type: 'string' },
      web: { type: 'string' },
      mail: { type: 'string' },
      releases: { type: 'string' },
      'docs-url': { type: 'string' },
      'repository-url': { type: 'string' },
      'support-email': { type: 'string' },
      'business-email': { type: 'string' },
      'trusted-proxies': { type: 'string' },
      'trust-proxy': { type: 'boolean' },
      'allow-unverified': { type: 'boolean' },
    },
    'serve',
  )
  if (parsed.positionals.length > 0) throw new CloudUsageError('serve takes no positional arguments')
  const port = portOption(parsed.values['port'], env.INFINIA_CLOUD_PORT, 'port', true)
  return {
    port,
    host: stringOption(parsed.values['host'], 'host') ?? '127.0.0.1',
    // serve's data-dir default is the serve default directory (spec R14).
    dataDir: dataDirOption(parsed.values['data-dir'], env, false),
    origin: originOption(parsed.values['origin'], env.INFINIA_CLOUD_ORIGIN, `http://127.0.0.1:${String(port)}`),
    webDir: directoryOption(stringOption(parsed.values['web'], 'web')),
    mail: mailOption(parsed.values['mail'], env.INFINIA_CLOUD_MAIL),
    releasesFile: stringOption(parsed.values['releases'], 'releases') ?? envOrUndefined(env.INFINIA_CLOUD_RELEASES),
    docsUrl: httpsUrlOption(parsed.values['docs-url'], env.INFINIA_CLOUD_DOCS_URL, 'docs-url') ?? null,
    repositoryUrl:
      httpsUrlOption(parsed.values['repository-url'], env.INFINIA_CLOUD_REPOSITORY_URL, 'repository-url') ?? null,
    supportEmail: emailOption(parsed.values['support-email'], env.INFINIA_CLOUD_SUPPORT_EMAIL, 'support-email'),
    businessEmail: emailOption(parsed.values['business-email'], env.INFINIA_CLOUD_BUSINESS_EMAIL, 'business-email'),
    trustedProxies: trustedProxiesArg(parsed.values, env),
    allowUnverified: parsed.values['allow-unverified'] === true,
  }
}

/**
 * The trusted-proxy configuration (specs/account R4 补 〔2026-12-30 补 ·
 * 安全审查〕): the explicit `--trusted-proxies` flag or its
 * `INFINIA_CLOUD_TRUSTED_PROXIES` environment default — a comma-separated
 * IP/CIDR list, validated here so an invalid entry is a usage error (exit 1)
 * — else the legacy `--trust-proxy` / `INFINIA_CLOUD_TRUST_PROXY=1` shorthand
 * (the loopback and private-network ranges), else `undefined` for the host's
 * loopback-only default.
 */
function trustedProxiesArg(values: Record<string, string | boolean | undefined>, env: NodeJS.ProcessEnv): string | undefined {
  const raw = stringOption(values['trusted-proxies'], 'trusted-proxies') ?? envOrUndefined(env.INFINIA_CLOUD_TRUSTED_PROXIES)
  if (raw !== undefined) {
    try {
      parseTrustedProxies(raw)
    } catch (error) {
      throw new CloudUsageError(error instanceof Error ? error.message : String(error))
    }
    return raw
  }
  return trustProxyOption(values['trust-proxy'], env) ? PRIVATE_TRUSTED_PROXIES.ranges.join(',') : undefined
}

function envOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === '' || trimmed === undefined ? undefined : trimmed
}

/**
 * The web directory is hosted only when it exists; a missing one is fine.
 * The path is made absolute first: the static file server insists on an
 * absolute root, and an operator naturally writes `--web packages/website/dist`
 * (a relative value used to abort the start with `E_ROOT_PATH_MUST_BE_ABSOLUTE`).
 */
function directoryOption(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const resolved = path.resolve(value)
  return existsSync(resolved) && statSync(resolved).isDirectory() ? resolved : undefined
}

/** The site platforms in the order the config lists them (specs/website). */
const SITE_PLATFORMS = ['macos-arm64', 'macos-x64', 'windows-x64', 'windows-arm64', 'linux-x64'] as const

/**
 * Reads and validates the `--releases` file: the website spec's JSON with
 * assets keyed by platform, mapped onto the protocol's array form. A
 * date-only `publishedAt` (the spec's example) is read as UTC midnight,
 * because the protocol schema wants a full ISO datetime. An absent file →
 * null; an invalid file is a usage error (the card's rule).
 */
function releaseFromFile(file: string | undefined): SiteRelease | null {
  if (file === undefined) return null
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new CloudUsageError(`--releases cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    throw new CloudUsageError(`--releases is not valid JSON: ${file}`)
  }
  const record = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as ReleasesFile
  const assets = (typeof record.assets === 'object' && record.assets !== null ? record.assets : {}) as Record<string, unknown>
  const assetList = SITE_PLATFORMS.filter((platform) => typeof assets[platform] === 'string').map((platform) => ({
    platform,
    url: assets[platform] as string,
  }))
  const publishedAt = typeof record.publishedAt === 'string' ? record.publishedAt : ''
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(publishedAt) ? `${publishedAt}T00:00:00Z` : publishedAt
  const candidate = {
    version: typeof record.version === 'string' ? record.version : '',
    publishedAt: normalized,
    assets: assetList,
  }
  const checked = SiteReleaseSchema.safeParse(candidate)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    const path = issue === undefined ? 'file' : issue.path.map((part: string | number | symbol) => String(part)).join('.')
    throw new CloudUsageError(`--releases does not match the release shape at ${path}`)
  }
  return checked.data
}

/** Builds the `GET /api/v1/site/config` answer once, from the flags. */
function siteConfigOf(args: CloudServeArgs, release: SiteRelease | null): SiteConfig {
  const candidate: SiteConfig = {
    name: 'Infinia',
    origin: args.origin,
    docsUrl: args.docsUrl,
    repositoryUrl: args.repositoryUrl,
    supportEmail: args.supportEmail,
    businessEmail: args.businessEmail,
    // "Mail is configured" means a request for a verification or reset mail
    // will succeed — true for the log mailer too, whose messages land in the
    // log for the operator to pick up. Under `--mail log` accounts are created
    // unverified (the mailer answers as configured), so the site must keep
    // offering「验证邮箱」: hiding it there would leave no way to verify at all.
    mailConfigured: args.mail.kind !== 'none',
    release,
  }
  const checked = SiteConfigSchema.safeParse(candidate)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    const path = issue?.path.map((part) => String(part)).join('.') ?? 'config'
    throw new CloudUsageError(`the site configuration is invalid at ${path}`)
  }
  return checked.data
}

/** The `infinia cloud serve` runner: resolves once the server has shut down. */
export async function runCloudServe(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const args = parseServeArgs(argv, env)
  // specs/account R13 补 (〔2026-12-13 补 · 代码审查〕): without a mail
  // service sign-up used to auto-verify, so on a public address anyone could
  // self-enrol as a publisher. A non-loopback bind without mail therefore
  // refuses to start unless `--allow-unverified` confirms it — and then
  // sign-up keeps accounts unverified, which keeps enrolment closed.
  const remote = !isLoopbackHost(args.host)
  const mailConfigured = args.mail.kind !== 'none'
  if (remote && !mailConfigured && !args.allowUnverified) {
    throw new CloudUsageError(
      'refusing to bind to a non-loopback address with no mail service configured: sign-up would mark every account verified, so anyone could self-enrol as a publisher. Configure --mail, or pass --allow-unverified to confirm (accounts stay unverified and publisher enrolment stays closed).',
    )
  }
  const logger = cloudServeLogger()
  // Uncoded 500s: the raw error goes to this logger, never to the client.
  routeInternalErrorsTo(logger)
  const mailer =
    args.mail.kind === 'smtp'
      ? createSmtpMailer(args.mail.url, logger)
      : args.mail.kind === 'log'
        ? createLogMailer(logger)
        : unconfiguredMailer()
  const release = releaseFromFile(args.releasesFile)
  const siteConfig = siteConfigOf(args, release)

  const ctx = await openCloudContext(args.dataDir, {
    logger,
    mailer,
    publicUrl: args.origin,
    autoVerifyWithoutMail: !remote,
  })
  const key = readStoreKeyPublic(ctx.paths.keyFile)
  const app = createCloudApp({
    accounts: ctx.accounts,
    oauth: ctx.oauth,
    store: ctx.publisherStore,
    entitlements: ctx.entitlements,
    limiter: ctx.limiter,
    siteConfig,
    // The mirrored release assets (specs/website R32) live beside the rest of
    // the data; the directory may not exist yet — every path then 404s until
    // the deploy pipeline mirrors a release onto it.
    downloadsDir: path.join(args.dataDir, 'downloads'),
    publicUrl: args.origin,
    secure: args.origin.startsWith('https://'),
    registerRoutes: registerCloudRoutes,
    ...(args.trustedProxies === undefined ? {} : { trustedProxies: args.trustedProxies }),
    version: readVersion(),
    ...(args.webDir === undefined ? {} : { staticDir: args.webDir }),
  })
  await app.listen({ port: args.port, host: args.host })
  const bound = app.server.address()
  const actualPort = typeof bound === 'object' && bound !== null ? bound.port : args.port
  // E17's two lines: the address (host printed as given) and the public key.
  io.out(`infinia cloud: listening on http://${args.host}:${String(actualPort)}`)
  io.out(JSON.stringify(key))
  if (remote && !mailConfigured) {
    io.out(
      'infinia cloud: WARNING no mail service configured; sign-up accounts stay unverified and publisher enrolment stays closed (--allow-unverified)',
    )
  }

  // SIGINT (E17): stop listening, release the store, exit 0. The handler
  // detaches itself first, so a repeat Ctrl-C keeps its default meaning.
  await new Promise<void>((resolveShutdown) => {
    const shutdown = (): void => {
      process.off('SIGINT', shutdown)
      void app
        .close()
        .catch(() => undefined)
        .then(() => {
          ctx.close()
          resolveShutdown()
        })
    }
    process.on('SIGINT', shutdown)
  })
}
