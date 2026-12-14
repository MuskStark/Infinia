import { homedir } from 'node:os'

import { createNodeFsPort } from '@infinia/v2-adapters'
import { MemoryService, SkillService, SkillTransferService } from '@infinia/v2-agent'
import type { TaskRegistrySource, ToolRegistry } from '@infinia/v2-agent'
import type { Clock, ComputerPort, Logger, StorePort } from '@infinia/v2-protocol'

import { resolveBuiltinSkillsRoot } from './skills-builtin.js'
import { createLiveSearchEndpoint } from './search.js'
import { createToolRegistry } from './tools.js'

/**
 * The skills/memory/registry block of the composition root (宿主接线卡
 * item 1, S-08/S-09): the skill service with its TTL scan cache, the memory
 * service over the LIVE workspace binding, and the one tool registry shared
 * by the session stack and the MCP projections. Behaviour-preserving move
 * out of `compose.ts` (same construction order).
 */

export interface SkillsMemoryWiring {
  store: StorePort
  clock: Clock
  logger: Logger
  dataDir: string
  /** Workspace root handed to the skill sources; `null` when unbound. */
  workspaceRoot: string | null
  /** Host environment values the run-command whitelist may pass through. */
  execEnv: Record<string, string>
  /** Live binding read for the memory project scope (S-09). */
  memoryWorkspaceRoot: () => Promise<string | null>
  /** Card C33: the lazy background-task registry source (see tools.ts). */
  tasks?: TaskRegistrySource
  /**
   * specs/settings R34〔2026-12-13 补 · 代码审查〕: this server's own origin —
   * set ⇒ the search-web adapter endpoint (`POST <origin>/api/v1/tools/search`)
   * is offered to the tool registry; the SearXNG provider lives in the
   * settings document (`client.webSearch`) and is read live by the route.
   */
  searchOrigin?: string
  /**
   * specs/computer S-26 R1: the computer-use port, built by the caller only
   * on a platform with a runtime; absent → the registry has no `computer` tool.
   */
  computer?: ComputerPort
}

export interface SkillsMemoryWired {
  /** The skill registry service (宿主接线卡 item 1). */
  skills: SkillService
  /** specs/skills R14–R17: import from a folder, discover, export. */
  skillTransfer: SkillTransferService
  /** The memory entry service (宿主接线卡 item 1). */
  memory: MemoryService
  /** The shared tool registry (batch-three tools; MCP projections join later). */
  registry: ToolRegistry
  /** TTL-guarded rescan (S-08 R1 with the wiring card's caching). */
  refreshSkills(): Promise<void>
  /** Marks the snapshot fresh after an explicit scan (PATCH/DELETE refresh). */
  markSkillsScanned(): void
}

export function wireSkillsMemoryRegistry(wiring: SkillsMemoryWiring): SkillsMemoryWired {
  // Skills (宿主接线卡 item 1, S-08): the builtin root prefers the adapters'
  // shipped directory when it actually serves the two `SKILL.md` files
  // (source-tree runs); a built/packaged layout gets verbatim inlined copies
  // materialized under the data directory (same carrying problem as the
  // model catalog, plan §9.4 todo 5).
  const fs = createNodeFsPort()
  const skills = new SkillService({
    fs,
    logger: wiring.logger,
    dataDir: wiring.dataDir,
    builtinRoot: resolveBuiltinSkillsRoot(wiring.dataDir),
    workspaceRoot: wiring.workspaceRoot,
  })
  // Scan cache (S-08 R1 with the wiring card's caching): `scan()` runs at
  // boot, on every `GET /skills` (inside `SkillService.list`) and before each
  // turn assembly only when the snapshot is older than the TTL; PATCH and
  // DELETE refresh the in-memory snapshot in place, so no other staleness
  // window exists.
  const SKILL_RESCAN_TTL_MS = 1_000
  let skillsScannedAt = Number.NEGATIVE_INFINITY
  const markSkillsScanned = (): void => {
    skillsScannedAt = wiring.clock.now()
  }
  const refreshSkills = async (): Promise<void> => {
    if (wiring.clock.now() - skillsScannedAt >= SKILL_RESCAN_TTL_MS) {
      await skills.scan()
      markSkillsScanned()
    }
  }

  // Memory (宿主接线卡 item 1, S-09): shared store; project scope is the LIVE binding.
  const memory = new MemoryService({
    store: wiring.store,
    clock: wiring.clock,
    workspaceRoot: wiring.memoryWorkspaceRoot,
  })

  // One tool registry shared by the session stack and the MCP projection
  // (宿主接线卡 item 1): batch-three tools plus the MCP projections.
  const registry = createToolRegistry(wiring.execEnv, {
    store: wiring.store,
    clock: wiring.clock,
    skills,
    ...(wiring.tasks === undefined ? {} : { tasks: wiring.tasks }),
    // specs/settings R34: the holder resolves asynchronously from the
    // persisted settings document; `current()` stays undefined until then
    // (the tool answers UNPROCESSABLE_SEARCH_UNCONFIGURED).
    ...(wiring.searchOrigin === undefined
      ? {}
      : { search: createLiveSearchEndpoint(wiring.store, wiring.searchOrigin).current }),
    ...(wiring.computer === undefined ? {} : { computer: wiring.computer }),
  })

  // The settings page's import / discover / export (specs/skills R14–R17):
  // the same filesystem port, the home directory the other agents use.
  const skillTransfer = new SkillTransferService({ fs, skills, dataDir: wiring.dataDir, homeDir: homedir() })

  return { skills, skillTransfer, memory, registry, refreshSkills, markSkillsScanned }
}
