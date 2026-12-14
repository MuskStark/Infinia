import { readFileSync } from 'node:fs'

// Update feed resolution (spec S-20 R15 + 「更新源文件」〔2026-12-03 补〕): the
// feed URL arrives through the runtime environment (`INFINIA_UPDATE_FEED`,
// development builds only) or through the build-time-injected resource file
// (`update-feed.json`, see packaging/update-feed.example.json; packaged
// builds only). Without either, the updater stays disabled — the honest
// answer in dev builds
// (R15) and the failure mode of a mispackaged app is a disabled updater,
// never a wrong one.

export interface UpdateFeedSource {
  /** Runtime environment (`process.env` in the entry); development builds only. */
  env: NodeJS.ProcessEnv
  /** `app.isPackaged` in the entry; dev builds read no resource file, packaged builds no environment. */
  isPackaged: boolean
  /** `process.resourcesPath` in the entry. */
  resourcesPath?: string
  /** Injectable file reader (tests); `readFileSync` by default. */
  readFile?: (path: string) => string
}

interface FeedFile {
  feedUrl?: unknown
}

/**
 * Resolves the update feed URL, or `null` when the updater must stay off.
 *
 * 〔2026-12-13 补 · 代码审查〕: a packaged app reads ONLY the resource file
 * written at packaging time and accepts ONLY `https:` — neither an
 * environment variable nor a plain `http:` feed may redirect an installed
 * app's updates. In development the environment variable is the source, and
 * plain `http:` is tolerated on loopback only (a local feed server for
 * updater tests).
 */
export function resolveUpdateFeedUrl(source: UpdateFeedSource): string | null {
  if (!source.isPackaged) {
    const fromEnv = source.env.INFINIA_UPDATE_FEED
    if (fromEnv === undefined || fromEnv === '') return null
    return validateFeedUrl(fromEnv, 'INFINIA_UPDATE_FEED', { allowLoopbackHttp: true })
  }
  if (source.resourcesPath === undefined) return null
  const path = source.resourcesPath.endsWith('/') || source.resourcesPath.endsWith('\\')
    ? `${source.resourcesPath}update-feed.json`
    : `${source.resourcesPath}/update-feed.json`
  let raw: string
  try {
    raw = (source.readFile ?? ((p: string) => readFileSync(p, 'utf8')))(path)
  } catch {
    return null
  }
  let parsed: FeedFile
  try {
    parsed = JSON.parse(raw) as FeedFile
  } catch {
    throw new Error(`update feed file at ${JSON.stringify(path)} is not valid JSON`)
  }
  if (typeof parsed.feedUrl !== 'string' || parsed.feedUrl === '') {
    throw new Error(`update feed file at ${JSON.stringify(path)} has no "feedUrl" string`)
  }
  return validateFeedUrl(parsed.feedUrl, 'update-feed.json', { allowLoopbackHttp: false })
}

/** Loopback hosts: a development-only plain `http:` feed is tolerated there. */
const LOOPBACK_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|\[0:0:0:0:0:0:0:1\])$/i

/** Only absolute `https:` URLs are feeds; anything else is a packaging error. */
function validateFeedUrl(
  value: string,
  origin: string,
  policy: { allowLoopbackHttp: boolean },
): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${origin} is not a valid URL: ${JSON.stringify(value)}`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`${origin} must be an http(s) URL, got protocol ${JSON.stringify(parsed.protocol)}`)
  }
  if (parsed.protocol === 'http:' && !(policy.allowLoopbackHttp && LOOPBACK_HOST.test(parsed.hostname))) {
    throw new Error(
      `${origin} must be an https URL, got ${JSON.stringify(value)} (plain http is only allowed in development on loopback)`,
    )
  }
  return parsed.toString()
}
