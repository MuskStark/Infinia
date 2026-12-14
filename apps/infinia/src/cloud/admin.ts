/// <reference types="node" />

import type { CliIo } from '../cli/serve.js'

import {
  CloudUsageError,
  cloudRuntimeError,
  limitOption,
  parseCloudArgs,
  stringOption,
  untilOption,
  withEnvDefault,
} from './args.js'
import { openCloudContext } from './context.js'

/**
 * `infinia cloud admin …` and `infinia cloud audit` (card R10.20, spec
 * specs/cli/SPEC.md R14 + specs/store R23): the operator commands over an
 * existing data directory — list, suspend, reinstate, grant-admin, the
 * paid-reservation grant / revoke (specs/store R27 〔2026-12-13 补 · 付费预留〕)
 * and the audit trail, newest first. All of them read or write the same
 * SQLite store a running serve uses; the 5 s busy timeout covers the overlap.
 */

/** Resolves the required `--data-dir` of the direct-reading commands. */
function requireDataDir(values: { 'data-dir'?: string | boolean }, env: NodeJS.ProcessEnv): string {
  const resolved = withEnvDefault(stringOption(values['data-dir'], 'data-dir'), 'data-dir', env.INFINIA_CLOUD_DATA_DIR)
  if (resolved === undefined) throw new CloudUsageError('missing required --data-dir <dir>')
  return resolved
}

/** `infinia cloud admin list`: one line per package, by id. */
async function adminList(dataDir: string, io: CliIo): Promise<void> {
  const ctx = await openCloudContext(dataDir)
  try {
    const rows = await ctx.publisherStore.adminList()
    for (const row of rows) {
      io.out(`${row.id}\t${row.status}\t${row.ownerEmail}\t${String(row.downloads)}`)
    }
  } finally {
    ctx.close()
  }
}

/** Shared shape of `suspend` / `reinstate`: one guard, then the mutation. */
async function adminSetStatus(dataDir: string, packageId: string, suspend: boolean, io: CliIo): Promise<void> {
  const ctx = await openCloudContext(dataDir)
  try {
    const updated = suspend
      ? await ctx.publisherStore.adminSuspend(packageId)
      : await ctx.publisherStore.adminReinstate(packageId)
    io.out(`${updated.id} ${updated.status}`)
  } catch (error) {
    throw cloudRuntimeError(error)
  } finally {
    ctx.close()
  }
}

/** `infinia cloud admin grant-admin <email>`: the admin role, or a refusal. */
async function adminGrantAdmin(dataDir: string, email: string, io: CliIo): Promise<void> {
  const ctx = await openCloudContext(dataDir)
  try {
    const account = await ctx.accounts.setAdmin(email, true)
    io.out(`${account.email} admin`)
  } catch (error) {
    throw cloudRuntimeError(error)
  } finally {
    ctx.close()
  }
}

/**
 * `infinia cloud admin grant <email> <package-id> [--until <ISO>]` (specs/
 * store R27 〔2026-12-13 补 · 付费预留〕): one paid-download entitlement,
 * idempotent — an existing row re-points at the new expiry.
 */
async function adminGrantEntitlement(dataDir: string, email: string, packageId: string, untilMs: number | null, io: CliIo): Promise<void> {
  const ctx = await openCloudContext(dataDir)
  try {
    const row = await ctx.entitlements.adminGrant({ email, packageId, untilMs })
    io.out(`${email} ${row.packageId} granted ${row.expiresAt === null ? 'permanent' : `--until ${row.expiresAt}`}`)
  } catch (error) {
    throw cloudRuntimeError(error)
  } finally {
    ctx.close()
  }
}

/** `infinia cloud admin revoke <email> <package-id>`: idempotent delete. */
async function adminRevokeEntitlement(dataDir: string, email: string, packageId: string, io: CliIo): Promise<void> {
  const ctx = await openCloudContext(dataDir)
  try {
    await ctx.entitlements.adminRevoke({ email, packageId })
    io.out(`${email} ${packageId} revoked`)
  } catch (error) {
    throw cloudRuntimeError(error)
  } finally {
    ctx.close()
  }
}

/** The `infinia cloud admin` dispatcher. */
export async function runAdmin(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const parsed = parseCloudArgs(
    argv,
    { 'data-dir': { type: 'string' }, until: { type: 'string' } },
    'admin',
  )
  const [action, target] = [parsed.positionals[0], parsed.positionals[1]]
  const dataDir = requireDataDir(parsed.values, env)
  if (action === 'list') {
    if (target !== undefined) throw new CloudUsageError('admin list takes no package id')
    await adminList(dataDir, io)
    return
  }
  if (action === 'suspend' || action === 'reinstate') {
    if (target === undefined || target === '') throw new CloudUsageError(`admin ${action} requires a <package-id>`)
    if (parsed.positionals.length > 2) throw new CloudUsageError('too many positional arguments')
    await adminSetStatus(dataDir, target, action === 'suspend', io)
    return
  }
  if (action === 'grant-admin') {
    if (target === undefined || target === '') throw new CloudUsageError('admin grant-admin requires an <email>')
    if (parsed.positionals.length > 2) throw new CloudUsageError('too many positional arguments')
    await adminGrantAdmin(dataDir, target.trim().toLowerCase(), io)
    return
  }
  if (action === 'grant' || action === 'revoke') {
    // grant <email> <package-id> [--until <ISO>] / revoke <email> <package-id>.
    const [email, packageId] = [target, parsed.positionals[2]]
    if (email === undefined || email === '') throw new CloudUsageError(`admin ${action} requires an <email> and a <package-id>`)
    if (packageId === undefined || packageId === '') throw new CloudUsageError(`admin ${action} requires a <package-id>`)
    if (parsed.positionals.length > 3) throw new CloudUsageError('too many positional arguments')
    if (parsed.values['until'] !== undefined && action === 'revoke') {
      throw new CloudUsageError('admin revoke takes no --until')
    }
    const address = email.trim().toLowerCase()
    if (action === 'grant') {
      const untilMs = untilOption(parsed.values['until'], Date.now())
      await adminGrantEntitlement(dataDir, address, packageId, untilMs, io)
    } else {
      await adminRevokeEntitlement(dataDir, address, packageId, io)
    }
    return
  }
  throw new CloudUsageError(`unknown admin action ${JSON.stringify(action ?? '')}`)
}

/** The `infinia cloud audit` runner: the newest `--limit` rows, newest first. */
export async function runAudit(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const parsed = parseCloudArgs(
    argv,
    { 'data-dir': { type: 'string' }, limit: { type: 'string' } },
    'audit',
  )
  const dataDir = requireDataDir(parsed.values, env)
  const limit = limitOption(parsed.values['limit'])
  const ctx = await openCloudContext(dataDir)
  try {
    const rows = await ctx.audit.recent(limit)
    for (const row of rows) {
      io.out(`${row.at}\t${row.action}\t${row.accountId ?? '-'}\t${row.ip === '' ? '-' : row.ip}`)
    }
  } catch (error) {
    throw cloudRuntimeError(error)
  } finally {
    ctx.close()
  }
}
