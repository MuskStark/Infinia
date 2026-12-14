import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createNodeFsPort, sha256Of } from '@infinia/v2-adapters'
import { PackageInstaller } from '@infinia/v2-agent'
import type { InstallerMcp } from '@infinia/v2-agent'
import type { InMemoryEventBus } from '@infinia/v2-server'
import type { Clock, Event, Logger, Sha256, StorePort } from '@infinia/v2-protocol'

/**
 * The plugin-package block of the composition root (card R10.19, specs/
 * packages S-13): the atomic installer over the host filesystem with its MCP
 * seam bound to the directory service of the running app, the R12 startup
 * cleanup of interrupted installs, and the installed-package skill roots —
 * the ledger's order, i.e. `packageId` ascending (R16), for `serve` to apply
 * right after the development registrations.
 */

export interface PackagesWiringInput {
  store: StorePort
  clock: Clock
  logger: Logger
  /** The fs root: the install directories and the dev registry live under it. */
  dataDir: string
  /** The MCP directory service the installer registers package servers into. */
  mcp: InstallerMcp
  /** The global-frame sink for the installer's `store.changed` events (R14). */
  bus: InMemoryEventBus
  /** Test overrides; the real implementations come from the adapters. */
  randomId?: (() => string) | undefined
  sha256?: Sha256 | undefined
  devPackageIds?: (() => Promise<readonly string[]>) | undefined
}

export interface PackagesWired {
  installer: PackageInstaller
  /** R12 startup cleanup of leftover staging directories; never rejects. */
  cleanup: Promise<void>
  /** Skill roots of the installed packages, `packageId` ascending (R16). */
  skillRoots(): Promise<string[]>
}

export function composePackages(input: PackagesWiringInput): PackagesWired {
  const installer = new PackageInstaller({
    fs: createNodeFsPort(),
    store: input.store,
    dataDir: input.dataDir,
    mcp: input.mcp,
    devPackageIds: input.devPackageIds ?? (() => Promise.resolve(readDevPackageIds(input.dataDir, input.logger))),
    randomId: input.randomId ?? (() => randomBytes(4).toString('hex')),
    sha256: input.sha256 ?? sha256Of,
    clock: input.clock,
    logger: input.logger,
    publish: (event: Event) => input.bus.publish(event),
  })
  // Best-effort (R12): a failing cleanup only warns — it must not block boot.
  const cleanup = installer.cleanupLeftovers().catch((error: unknown) => {
    input.logger.warn('package leftover cleanup failed; continuing', {
      error: error instanceof Error ? error.message : String(error),
    })
  })
  return {
    installer,
    cleanup,
    // The ledger is kept sorted by packageId (R13), so the roots inherit the
    // R16 order; roots without a `skills/` directory scan as empty.
    skillRoots: async () => {
      const installed = await installer.installed()
      return installed.map((record) => join(input.dataDir, 'packages', record.packageId))
    },
  }
}

/**
 * The ids registered in `<dataDir>/packages/dev.json` (specs/packages R16).
 * A missing file is the empty registry; a file that exists but is unreadable
 * warns and reads as empty — the mutual exclusion degrades instead of
 * blocking every install.
 */
function readDevPackageIds(dataDir: string, logger: Logger): string[] {
  let raw: string
  try {
    raw = readFileSync(join(dataDir, 'packages', 'dev.json'), 'utf8')
  } catch {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    logger.warn('the dev registry is not valid JSON; packages install without the dev exclusion', {
      path: join(dataDir, 'packages', 'dev.json'),
    })
    return []
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { devPlugins?: unknown }).devPlugins)
  ) {
    logger.warn('the dev registry has an unexpected shape; packages install without the dev exclusion', {
      path: join(dataDir, 'packages', 'dev.json'),
    })
    return []
  }
  const ids: string[] = []
  for (const item of (parsed as { devPlugins: unknown[] }).devPlugins) {
    const id = typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : undefined
    if (typeof id === 'string' && id !== '') ids.push(id)
  }
  return ids
}
