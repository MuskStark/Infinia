/// <reference types="node" />

import { CliRuntimeError, parseCommandArgs } from '../cli/serve.js'
import { defaultDataDir } from '../compose/env.js'

import type { ParseArgsConfig } from 'node:util'

/**
 * Flag parsing and validation for the `infinia cloud` command family (card
 * R10.20, spec specs/cli/SPEC.md R14): strict `node:util` parseArgs (R2), the
 * `INFINIA_CLOUD_*` environment defaults with the flags taking priority, and
 * the address validations the spec makes usage errors (an origin without a
 * path, https for the outbound URLs, smtp for the mail URL).
 */

/** The cloud family's own usage text (the main USAGE only covers serve…dev). */
export const CLOUD_USAGE = [
  'usage: infinia cloud serve [--port <n>] [--host <addr>] [--data-dir <dir>] [--origin <url>] [--web <dir>] [--mail <url|log>] [--releases <file>] [--docs-url <url>] [--repository-url <url>] [--support-email <addr>] [--business-email <addr>] [--trusted-proxies <ip/cidr,...>]',
  'usage: infinia cloud keys show --data-dir <dir>',
  'usage: infinia cloud seed --data-dir <dir> [--packages <dir>] [--email <addr>] [--password <secret>]',
  'usage: infinia cloud admin list --data-dir <dir>',
  'usage: infinia cloud admin suspend|reinstate <package-id> --data-dir <dir>',
  'usage: infinia cloud admin grant-admin <email> --data-dir <dir>',
  'usage: infinia cloud admin grant <email> <package-id> [--until <ISO>] --data-dir <dir>',
  'usage: infinia cloud admin revoke <email> <package-id> --data-dir <dir>',
  'usage: infinia cloud audit --data-dir <dir> [--limit <n>]',
].join('\n')

/**
 * A usage error carrying the cloud usage text instead of the serve one (the
 * spec's R1 error shape and the exit-code table: exit 1).
 */
export class CloudUsageError extends Error {
  constructor(detail: string) {
    super(`${detail}\n${CLOUD_USAGE}`)
    this.name = 'CloudUsageError'
  }
}

/** `parseCommandArgs` with the cloud usage text on every refusal. */
export function parseCloudArgs(
  argv: readonly string[],
  options: NonNullable<ParseArgsConfig['options']>,
  command: string,
): { positionals: string[]; values: Record<string, string | boolean | undefined> } {
  try {
    return parseCommandArgs(argv, options, command)
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error)
    throw new CloudUsageError(detail)
  }
}

/** Reads a string flag; a bare `--flag` without a value is a usage error. */
export function stringOption(value: string | boolean | undefined, flag: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value
  throw new CloudUsageError(`--${flag} requires a value`)
}

/** Flag value, else the `INFINIA_CLOUD_*` environment default, else undefined. */
export function withEnvDefault(value: string | boolean | undefined, flag: string, envValue: string | undefined): string | undefined {
  const fromFlag = stringOption(value, flag)
  if (fromFlag !== undefined) return fromFlag
  const fromEnv = envValue?.trim()
  return fromEnv === '' || fromEnv === undefined ? undefined : fromEnv
}

/**
 * A port the spec bounds to 1–65535; `cloud serve` also accepts 0 ("print
 * the port actually bound", the card's E17 note).
 */
export function portOption(value: string | boolean | undefined, envValue: string | undefined, flag: string, allowZero = false): number {
  const raw = withEnvDefault(value, flag, envValue) ?? String(24180)
  const parsed = Number(raw)
  const floor = allowZero ? 0 : 1
  if (!Number.isInteger(parsed) || parsed < floor || parsed > 65535) {
    throw new CloudUsageError(`--${flag} must be an integer between ${String(floor)} and 65535, got ${JSON.stringify(raw)}`)
  }
  return parsed
}

/**
 * `--origin`: an http/https URL without a path, query, fragment or userinfo
 * (spec R14: "not … a URL of http / https, or --origin with a path, query,
 * fragment" is a usage error).
 */
export function originOption(value: string | boolean | undefined, envValue: string | undefined, fallback: string): string {
  const raw = withEnvDefault(value, 'origin', envValue) ?? fallback
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new CloudUsageError(`--origin is not a valid URL: ${JSON.stringify(raw)}`)
  }
  const wellFormed =
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    parsed.pathname === '/' &&
    parsed.search === '' &&
    (parsed.hash === '' || parsed.hash === '#') &&
    parsed.username === '' &&
    parsed.password === ''
  if (!wellFormed) {
    throw new CloudUsageError(
      `--origin must be an http:// or https:// address without a path, query or fragment, got ${JSON.stringify(raw)}`,
    )
  }
  return raw
}

/** An outbound https address (`--docs-url`, `--repository-url`); '' → undefined. */
export function httpsUrlOption(value: string | boolean | undefined, envValue: string | undefined, flag: string): string | undefined {
  const raw = withEnvDefault(value, flag, envValue)
  if (raw === undefined) return undefined
  if (!/^https:\/\/\S+$/.test(raw)) {
    throw new CloudUsageError(`--${flag} must be an https:// URL, got ${JSON.stringify(raw)}`)
  }
  return raw
}

/** A displayed contact address; kept conservative (non-empty, bounded, has an @). */
export function emailOption(value: string | boolean | undefined, envValue: string | undefined, flag: string): string | null {
  const raw = withEnvDefault(value, flag, envValue)
  if (raw === undefined) return null
  const trimmed = raw.trim()
  if (trimmed.length < 3 || trimmed.length > 254 || !trimmed.includes('@')) {
    throw new CloudUsageError(`--${flag} must be an email address, got ${JSON.stringify(raw)}`)
  }
  return trimmed
}

/** `--mail log` or an smtp:// / smtps:// URL; anything else is a usage error. */
export function mailOption(
  value: string | boolean | undefined,
  envValue: string | undefined,
): { kind: 'log' } | { kind: 'smtp'; url: string } | { kind: 'none' } {
  const raw = withEnvDefault(value, 'mail', envValue)
  if (raw === undefined) return { kind: 'none' }
  if (raw === 'log') return { kind: 'log' }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new CloudUsageError(`--mail must be "log" or an smtp://[user:pass@]host[:port] URL, got ${JSON.stringify(raw)}`)
  }
  if ((parsed.protocol !== 'smtp:' && parsed.protocol !== 'smtps:') || parsed.hostname === '') {
    throw new CloudUsageError(`--mail must be "log" or an smtp://[user:pass@]host[:port] URL, got ${JSON.stringify(raw)}`)
  }
  return { kind: 'smtp', url: raw }
}

/**
 * `--trust-proxy`: the boolean flag of the earlier revisions, defaulted by
 * `INFINIA_CLOUD_TRUST_PROXY=1`. It is the shorthand for trusting the
 * loopback and the private-network proxies (specs/account R4 补 〔2026-12-30
 * 补 · 安全审查〕); the explicit `--trusted-proxies` / `INFINIA_CLOUD_TRUSTED_PROXIES`
 * list replaces it and wins when both are given.
 */
export function trustProxyOption(value: string | boolean | undefined, env: NodeJS.ProcessEnv): boolean {
  if (value === true) return true
  if (value === undefined) return env.INFINIA_CLOUD_TRUST_PROXY === '1'
  throw new CloudUsageError('--trust-proxy does not take a value')
}

/** `--limit` of `cloud audit`: 1–1000, else a usage error (spec's table). */
export function limitOption(value: string | boolean | undefined): number {
  const raw = stringOption(value, 'limit') ?? '50'
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
    throw new CloudUsageError(`--limit must be an integer between 1 and 1000, got ${JSON.stringify(raw)}`)
  }
  return parsed
}

/**
 * `--until <ISO>` of `cloud admin grant` (specs/store R27 〔2026-12-13 补 ·
 * 付费预留〕): a valid ISO datetime strictly in the future, else a usage
 * error; absent = permanent (`null`).
 */
export function untilOption(value: string | boolean | undefined, nowMs: number): number | null {
  const raw = stringOption(value, 'until')
  if (raw === undefined) return null
  const time = new Date(raw).getTime()
  const shaped = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)
  if (Number.isNaN(time) || !shaped) {
    throw new CloudUsageError(`--until must be an ISO datetime, got ${JSON.stringify(raw)}`)
  }
  if (time <= nowMs) {
    throw new CloudUsageError(`--until must be in the future, got ${JSON.stringify(raw)}`)
  }
  return time
}

/**
 * The data directory of every cloud subcommand: the flag wins, then
 * `INFINIA_CLOUD_DATA_DIR`; `serve` additionally falls back to the serve
 * default while the direct-reading commands treat a missing value as a
 * usage error (the spec lists `--data-dir` on each of them).
 */
export function dataDirOption(value: string | boolean | undefined, env: NodeJS.ProcessEnv, required: boolean): string {
  const resolved = withEnvDefault(value, 'data-dir', env.INFINIA_CLOUD_DATA_DIR)
  if (resolved === undefined) {
    if (required) throw new CloudUsageError('missing required --data-dir <dir>')
    return defaultCloudDataDir(env)
  }
  return resolved
}

/** `$XDG_DATA_HOME/infinia` or `~/.local/share/infinia` (serve's default). */
function defaultCloudDataDir(env: NodeJS.ProcessEnv): string {
  return defaultDataDir(env)
}

/** Maps a cloud domain refusal onto the CLI's runtime error (exit code 2). */
export function cloudRuntimeError(error: unknown): CliRuntimeError {
  const message = error instanceof Error ? error.message : String(error)
  const code = (error as { code?: unknown }).code
  if (code === 'PACKAGE_NOT_FOUND') return new CliRuntimeError(`package not found: ${message}`)
  if (code === 'ACCOUNT_NOT_FOUND') return new CliRuntimeError(`account not found: ${message}`)
  return new CliRuntimeError(message)
}
