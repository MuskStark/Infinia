/// <reference types="node" />

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { inspectIpk } from '@infinia/v2-agent'
import { ACCOUNTS, AccountRowSchema, CloudError, openPortalSession, readRow } from '@infinia/v2-cloud'
import { sha256Of } from '@infinia/v2-adapters'
import type { PackageInspection } from '@infinia/v2-protocol'

import { buildNormalized } from '../cli/build.js'
import { CliRuntimeError } from '../cli/serve.js'
import type { CliIo } from '../cli/serve.js'
import { createStoreZip, entriesFrom } from '../cli/package.js'

import { CloudUsageError, parseCloudArgs, stringOption, withEnvDefault } from './args.js'
import { openCloudContext } from './context.js'
import type { CloudContext } from './context.js'

/**
 * `infinia cloud seed` (card R10.20, spec specs/cli/SPEC.md R14): guarantees
 * an admin + publisher account for the given email and imports every `.ipk`
 * of a package directory as one published package owned by it. Without
 * `--packages` the official packages of the repository's `store/official/`
 * (specs/store R28, 〔2026-12-13 补 · 付费预留〕 — the single source of truth)
 * are built with the real `infinia package` pipeline into a temporary
 * directory and imported through the same path.
 *
 * Error policy (card): a package that fails inspection stops the run with a
 * runtime error (exit 2, the reason code on stderr); packages imported
 * before it stay. Already-existing packages are skipped, which makes a rerun
 * a no-op.
 */

const DEFAULT_SEED_EMAIL = 'official@infinia.local'

/** One `.ipk` file ready to import. */
interface SeedFile {
  fileName: string
  path: string
}

/** Lists the `.ipk` files of `dir` sorted by file name (the card's order). */
function listSeedFiles(dir: string): SeedFile[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch (error) {
    throw new CliRuntimeError(`cannot read the package directory ${dir}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return entries
    .filter((name) => name.endsWith('.ipk'))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((fileName) => ({ fileName, path: join(dir, fileName) }))
}

/** True when `candidate` holds at least one `app.infinia.*` package directory. */
function looksLikeOfficialStore(candidate: string): boolean {
  try {
    for (const name of readdirSync(candidate)) {
      if (name.startsWith('app.infinia.') && statSync(join(candidate, name)).isDirectory()) return true
    }
  } catch {
    return false
  }
  return false
}

/**
 * Locates the repository's `store/official` directory (specs/store R28) by
 * walking up from the working directory and then from this module's
 * directory (the built CLI lives at `<repo>/apps/infinia/dist`), so the
 * command works from any checkout depth. `null` = not found (a usage error
 * for the default seed).
 */
export function findOfficialStoreDir(starts: readonly string[]): string | null {
  for (const start of starts) {
    let current = start
    for (;;) {
      const candidate = join(current, 'store', 'official')
      if (looksLikeOfficialStore(candidate)) return candidate
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
  }
  return null
}

/**
 * Builds every `app.infinia.*` directory under the official store root with
 * the real build + package pipeline (specs/cli R8/R9) and writes the `.ipk`
 * bytes into `artifactDir` (builds go to the separate `distDir`, which the
 * next build clears). A package that fails validation stops the run — the
 * directory is the source of truth and must build.
 */
function buildOfficialPackages(storeDir: string, artifactDir: string, distDir: string, io: CliIo): SeedFile[] {
  const files: SeedFile[] = []
  for (const name of readdirSync(storeDir).sort()) {
    const dir = join(storeDir, name)
    if (!name.startsWith('app.infinia.') || !statSync(dir).isDirectory()) continue
    const built = buildNormalized(dir, distDir, false, io)
    if (!built.validated) {
      throw new CliRuntimeError(`official package ${dir} failed the build validation; fix store/official first`)
    }
    const fileName = `${built.id}-${built.version}.ipk`
    writeFileSync(join(artifactDir, fileName), createStoreZip(entriesFrom(distDir)))
    files.push({ fileName, path: join(artifactDir, fileName) })
  }
  return files
}

/** The official packages, built from the repo's store/official into fresh temporary directories. */
function materializeOfficialPackages(io: CliIo): { dir: string; extraDirs: string[]; files: SeedFile[] } {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-cloud-seed-'))
  const distDir = mkdtempSync(join(tmpdir(), 'infinia-cloud-seed-dist-'))
  const storeDir =
    findOfficialStoreDir([process.cwd(), fileURLToPath(new URL('.', import.meta.url))]) ??
    (() => {
      throw new CloudUsageError(
        'the official packages directory (store/official) was not found; run inside the repository or pass --packages <dir of .ipk files>',
      )
    })()
  return { dir, extraDirs: [distDir], files: buildOfficialPackages(storeDir, dir, distDir, io) }
}

/** A 16-character base64url password (R1 bounds: 8–128 characters). */
function generatedPassword(): string {
  return randomBytes(12).toString('base64url')
}

/** Inspects one package's bytes; a refusal becomes the card's runtime error. */
async function inspectSeedPackage(bytes: Buffer, fileName: string): Promise<PackageInspection> {
  try {
    return await inspectIpk(bytes, { sha256: sha256Of })
  } catch (error) {
    const reason = (error as { reason?: unknown }).reason
    const detail = error instanceof Error ? error.message : String(error)
    throw new CliRuntimeError(
      `package ${fileName} failed inspection (${typeof reason === 'string' ? reason : 'PACKAGE_INVALID'}): ${detail}`,
    )
  }
}

/**
 * Guarantees an admin + publisher account for `email`, reusing an existing
 * account. A generated password is printed once, to stdout, exactly when one
 * was generated (never for an existing account).
 */
async function ensureSeedAccount(
  email: string,
  passwordFlag: string | undefined,
  ctx: CloudContext,
  io: CliIo,
): Promise<string> {
  const existing = await readRow(ctx.store, ACCOUNTS, email, AccountRowSchema)
  if (existing !== null) {
    // Reuse: open a portal session to run the idempotent publisher enrolment.
    const token = await openPortalSession(ctx.store, ctx.bytes, existing.id, ctx.clock.now())
    await ctx.accounts.enrolPublisher(token)
    await ctx.accounts.setAdmin(email, true)
    return existing.id
  }
  const password = passwordFlag ?? generatedPassword()
  const { account, portalToken } = await ctx.accounts.signUp({ body: { email, password }, ip: '' })
  if (passwordFlag === undefined) io.out(`generated password for ${email}: ${password}`)
  await ctx.accounts.enrolPublisher(portalToken)
  await ctx.accounts.setAdmin(email, true)
  return account.id
}

/** The `infinia cloud seed` runner. */
export async function runSeed(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const parsed = parseCloudArgs(
    argv,
    {
      'data-dir': { type: 'string' },
      packages: { type: 'string' },
      email: { type: 'string' },
      password: { type: 'string' },
    },
    'seed',
  )
  const dataDir = withEnvDefault(
    stringOption(parsed.values['data-dir'], 'data-dir'),
    'data-dir',
    env.INFINIA_CLOUD_DATA_DIR,
  )
  if (dataDir === undefined) throw new CloudUsageError('missing required --data-dir <dir>')
  const packagesDir = stringOption(parsed.values['packages'], 'packages')
  const email = (stringOption(parsed.values['email'], 'email') ?? DEFAULT_SEED_EMAIL).trim().toLowerCase()
  const passwordFlag = stringOption(parsed.values['password'], 'password')

  const ctx = await openCloudContext(dataDir)
  let staging: string | null = null
  let extraStaging: string[] = []
  try {
    const source =
      packagesDir === undefined
        ? materializeOfficialPackages(io)
        : { dir: packagesDir, extraDirs: [] as string[], files: listSeedFiles(packagesDir) }
    if (packagesDir === undefined) {
      staging = source.dir
      extraStaging = source.extraDirs
    }
    const accountId = await ensureSeedAccount(email, passwordFlag, ctx, io)
    for (const file of source.files) {
      let bytes: Buffer
      try {
        bytes = readFileSync(file.path)
      } catch (error) {
        throw new CliRuntimeError(`cannot read ${file.path}: ${error instanceof Error ? error.message : String(error)}`)
      }
      const inspection = await inspectSeedPackage(bytes, file.fileName)
      const label = `${inspection.manifest.id}@${inspection.manifest.version}`
      try {
        await ctx.publisherStore.createPackage({
          accountId,
          body: {
            id: inspection.manifest.id,
            name: inspection.manifest.name,
            summary: inspection.manifest.description,
            description: inspection.manifest.description,
            category: 'other',
          },
        })
      } catch (error) {
        if (error instanceof CloudError && error.code === 'PACKAGE_CONFLICT') {
          io.out(`skipped ${label}`)
          continue
        }
        throw error
      }
      await ctx.publisherStore.uploadVersion({ accountId, packageId: inspection.manifest.id, bytes, changelog: null })
      await ctx.publisherStore.publish(accountId, inspection.manifest.id)
      io.out(`seeded ${label}`)
    }
  } finally {
    ctx.close()
    if (staging !== null) rmSync(staging, { recursive: true, force: true })
    for (const dir of extraStaging) rmSync(dir, { recursive: true, force: true })
  }
}
