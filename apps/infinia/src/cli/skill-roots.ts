/// <reference types="node" />

import type { Event, Logger } from '@infinia/v2-protocol'

import { readDevRegistrations } from './dev.js'

/**
 * The skill sources an `infinia serve` adds to the skill scan besides the
 * builtin, user and project ones: the plugin directories registered by
 * `infinia dev` (card R4.1), then the installed packages' roots in ledger
 * order — `packageId` ascending (card R10.19, specs/packages R16). Applied
 * once at boot, and again whenever the installed set changes while the app
 * runs.
 */

/** What the skill-root functions need from the composed app. */
export interface SkillRootsHost {
  dataDir: string
  skills: {
    setDevSkillRoots(roots: readonly string[]): void
    scan(): Promise<void>
  }
  /** Skill roots of the installed packages (ledger order), read fresh each time. */
  packageSkillRoots?: (() => Promise<readonly string[]>) | undefined
}

/** The live-event sink of the composed app. */
export interface EventSink {
  subscribe(handler: (event: Event) => void): () => void
}

/** The R4.1 + R10.19 seam, extended by card R10.19 (specs/packages R16): after
 * the boot skill scan, the plugin directories registered in
 * `<dataDir>/packages/dev.json` become an extra skill source, followed by the
 * installed packages' skill roots in ledger order (`packageId` ascending).
 * Returns the roots actually applied (empty when neither source contributes).
 */
export async function applyDevSkillRoots(composed: SkillRootsHost): Promise<string[]> {
  const registrations = readDevRegistrations(composed.dataDir)
  const packageRoots = composed.packageSkillRoots === undefined ? [] : await composed.packageSkillRoots()
  if (registrations.length === 0 && packageRoots.length === 0) return []
  return applyRoots(composed, [...registrations.map((registration) => registration.path), ...packageRoots])
}

async function applyRoots(composed: SkillRootsHost, roots: readonly string[]): Promise<string[]> {
  composed.skills.setDevSkillRoots(roots)
  await composed.skills.scan()
  return [...roots]
}

/**
 * Keeps the installed packages' skill roots in step with the ledger while the
 * app runs (card R10, found in the store walkthrough). The roots used to be
 * applied at boot only, so a skill package installed from the store stayed
 * invisible until a restart — its MCP servers appeared at once, because the
 * installer writes them into the directory itself, but its skills did not.
 * The installer announces every install, update and uninstall with a
 * `store.changed` frame; each one re-applies the roots and rescans (a frame
 * that arrives mid-scan queues exactly one more pass). A failing rescan is
 * logged and never reaches the publisher. Returns the unsubscribe handle.
 */
export function watchInstalledSkillRoots(composed: SkillRootsHost, sink: EventSink, logger: Logger): () => void {
  let running = false
  let again = false
  const run = async (): Promise<void> => {
    running = true
    try {
      do {
        again = false
        // Always applied, roots included when empty: uninstalling the last
        // package must not leave its root behind as a scan source.
        const registrations = readDevRegistrations(composed.dataDir)
        const packageRoots = composed.packageSkillRoots === undefined ? [] : await composed.packageSkillRoots()
        await applyRoots(composed, [...registrations.map((registration) => registration.path), ...packageRoots])
      } while (again)
    } catch (error) {
      logger.warn('installed package skill roots were not reapplied', {
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      running = false
    }
  }
  return sink.subscribe((event) => {
    if (event.type !== 'store.changed') return
    if (running) {
      again = true
      return
    }
    void run()
  })
}
