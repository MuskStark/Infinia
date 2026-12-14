import {
  ToolRegistry,
  createAskUserTool,
  createApplyPatchTool,
  createComputerTool,
  createEnterPlanModeTool,
  createExitPlanModeTool,
  createMemoryTool,
  createReadSessionTool,
  createSkillTool,
  registerFileTools,
  registerSystemTools,
} from '@infinia/v2-agent'
import type { SearchEndpointConfig, SessionModePortSource, SkillService, TaskRegistrySource } from '@infinia/v2-agent'
import type { Clock, ComputerPort, StorePort } from '@infinia/v2-protocol'

/**
 * Built-in tool registration for the composition root (wiring card). The
 * `run-command` environment whitelist is given here: the composition root is
 * expected to supply the host-side values the tool's own whitelist may pass
 * through, so the list below mirrors `run-command`'s `ENV_WHITELIST` names.
 */
const EXEC_ENV_NAMES = [
  'PATH',
  'HOME',
  'LANG',
  'LC_ALL',
  'TZ',
  'TMPDIR',
  'SHELL',
  'SystemRoot',
  'COMSPEC',
  'PATHEXT',
] as const

/** Picks the whitelisted variables out of the host environment. */
export function execEnvFrom(env: NodeJS.ProcessEnv): Record<string, string> {
  const picked: Record<string, string> = {}
  for (const name of EXEC_ENV_NAMES) {
    const value = env[name]
    if (value !== undefined && value !== '') picked[name] = value
  }
  return picked
}

/** Services the batch-three tools need, all built once in `compose.ts`. */
export interface ToolRegistryServices {
  /** The session-log store (`read-session` reads other sessions from it). */
  store: StorePort
  /** Timestamps for `memory` entries. */
  clock: Clock
  /** The `skill` tool's loader (the skill registry snapshot). */
  skills: SkillService
  /**
   * Card C33〔2026-12-04 补〕: the per-session background task registry source
   * behind run-command's `runInBackground`, `task-output` and `task-stop`.
   * The source is a lazy closure — the session service does not exist yet at
   * registry-construction time and is filled in by `compose.ts` afterwards.
   */
  tasks?: TaskRegistrySource
  /**
   * specs/settings R34〔2026-12-13 补 · 代码审查〕: the search-web endpoint
   * getter — a closure so the boot-time settings read (async) can land after
   * the synchronous registry build; `undefined` = unconfigured (the tool
   * answers UNPROCESSABLE_SEARCH_UNCONFIGURED). See compose/search.ts.
   */
  search?: () => SearchEndpointConfig | undefined
  /** S-26: the computer-use port; present only where the platform has a runtime. */
  computer?: ComputerPort
}

/**
 * The registry every session shares: file tools, the system batch, ask-user,
 * and the batch-three tools (宿主接线卡 item 1): `apply-patch`, `read-session`
 * (over the shared store), `skill` (over the skill service) and `memory`.
 * ask-user needs no ports — it parks on the session's question broker, which
 * the session service wires per runtime.
 */
export function createToolRegistry(execEnv: Record<string, string>, services: ToolRegistryServices): ToolRegistry {
  const registry = new ToolRegistry()
  registerFileTools(registry)
  // C26〔2026-12-04 补〕: the clock stamps the todo tool's stored `updatedAt`,
  // the write fact the R39 stale-todo cadence reads.
  const systemOptions: {
    execEnv: Record<string, string>
    clock: Clock
    tasks?: TaskRegistrySource
    search?: SearchEndpointConfig
  } = { execEnv, clock: services.clock, ...(services.tasks === undefined ? {} : { tasks: services.tasks }) }
  // specs/settings R34: the live endpoint getter rides the options object —
  // the tool reads `options.search` on every call.
  if (services.search !== undefined) {
    Object.defineProperty(systemOptions, 'search', { get: () => services.search!() })
  }
  registerSystemTools(registry, systemOptions)
  registry.register(createAskUserTool())
  registry.register(createApplyPatchTool())
  registry.register(createReadSessionTool({ store: services.store }))
  registry.register(createSkillTool(services.skills))
  registry.register(createMemoryTool(services.clock))
  // S-26 R1 (card C1, card C3 wires the real port): the tool is registered
  // only where the composition root provides the port, so the catalog
  // snapshot of an unsupported platform carries no `computer`.
  if (services.computer !== undefined) {
    registry.register(createComputerTool(services.computer))
  }
  return registry
}

/**
 * Plan-mode tools (specs/tools/builtin.md enter/exit-plan-mode 〔2026-12-04
 * 补〕): registered once the session service exists (like the `task` tool) so
 * the `SessionModePortSource` can resolve each call's port over the live
 * orchestrator — the mode change is a session patch (S-04 R25), never a
 * direct edit of the session resource.
 */
export function registerPlanModeTools(registry: ToolRegistry, modes: SessionModePortSource): void {
  registry.register(createEnterPlanModeTool(modes))
  registry.register(createExitPlanModeTool(modes))
}
