import type { StorePort } from '@infinia/v2-protocol'
import type {
  McpServerService,
  MemoryService,
  ProjectService,
  SessionLogService,
  SessionService,
  SessionState,
  SkillService,
  WorkspaceService,
} from '@infinia/v2-agent'
import type { Event, Logger, SessionEventInput, SnapshotStore, Workspace } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'

import { ensureHostDirectoryProject } from './projects.js'
import { createSessionEventWriter } from './routes.js'

/**
 * Boot chain of the composition root (收尾卡 split from `compose.ts`): the
 * one-shot startup promises (session recovery, workspace binding, skill
 * scan, MCP restore, interrupted-run recovery), the R35 append → publish
 * writer handle and the DELETE /sessions/:id cascade. Kept apart from the
 * service construction so `compose.ts` stays under the 500-line rule
 * (plan §2.3 rule 5); everything here is pure wiring, no new I/O seams.
 */

/** Everything the boot chain reads, all built once in `compose.ts`. */
export interface BootWiringDeps {
  /** The store, wrapped with the atomic counter at the composition root
   * (specs/workflow R31〔2026-12-29 补 · 安全审查〕). */
  store: StorePort
  logs: SessionLogService
  sessions: SessionService
  bus: InMemoryEventBus
  workspaceService: WorkspaceService
  /** CLI workspace root; `null` when unbound (no binding promise at all). */
  workspace: string | null
  skills: SkillService
  /** Runs a cached skill rescan (compose.ts TTL wrapper). */
  refreshSkills: () => Promise<void>
  mcp: McpServerService
  /** The wired workflow engine (`wireWorkflows` result: recover + service). */
  workflows: { recover: () => Promise<string[]> }
  memory: MemoryService
  snapshots: SnapshotStore
  /** The project service backing the R8a host-directory ensure (card P2). */
  projects: ProjectService
  /** Shared logger for the R8a skip/reuse lines (card P2). */
  logger?: Logger | undefined
}

/** The boot promises and hooks the composition root exposes further. */
export interface BootWiring {
  /** Boot recovery of every persisted session (`StorePort.listSessions`). */
  recovery: Promise<SessionState[]>
  /** Binds the CLI workspace into the workspace service; `null` when unbound. */
  workspaceBind: Promise<Workspace | null> | null
  /** Boot skill scan (S-08 R1); resolves when fresh. */
  skillsScan: Promise<void>
  /** Boot restore of every persisted MCP server (S-07 R8); never rejects. */
  mcpRestore: Promise<void>
  /** Boot recovery of interrupted runs (E17): they become failed/INTERRUPTED. */
  workflowsRecover: Promise<string[]>
  /**
   * specs/projects R8a (card P2): ensures a project exists for the effective
   * host-level binding (CLI now or persisted from an earlier boot). Never
   * rejects — an invalid/unreadable directory is skipped with a log line.
   */
  hostProjectEnsure: Promise<void>
  /**
   * The R35 append → publish pipeline (card 快照接线): log append, fold into
   * the live state, bus publication.
   */
  appendSessionEvent: (record: SessionEventInput) => Promise<Event>
  /** The DELETE /sessions/:id cascade (宿主接线卡 item 3). */
  onSessionDeleted: (sessionId: string) => Promise<void>
}

export function wireBoot(deps: BootWiringDeps): BootWiring {
  const { store, logs, sessions, bus, workspaceService, workspace, skills, refreshSkills, mcp, workflows, memory, snapshots, projects, logger } =
    deps

  // The R35 frame pipeline (card 快照接线): one writer shared by the
  // workspace facet (revert frames) and the exposed composition handle.
  const appendSessionEvent = createSessionEventWriter({ logs, sessions, bus })

  // Boot recovery: every persisted session reloads through the orchestrator
  // (dangling turns close, restored queues continue — S-01 R15/S-04 R10).
  // Run logs share the frame table under `r_`-prefixed keys (S-10 R16), so
  // they are filtered out here — runs recover through `workflowsRecover`.
  // The no-op catch keeps teardown-order rejections (store closed before the
  // boot chain settles, as in tests) from surfacing as unhandled; real
  // consumers await the original promise and still see the error.
  const recovery: Promise<SessionState[]> = store
    .listSessions()
    .then((ids) => sessions.recover(ids.filter((id) => !id.startsWith('r_'))))
  recovery.catch(() => undefined)

  // An explicitly given workspace seeds the persisted binding on this boot
  // (R17 keeps rebinding independent of running sessions).
  const workspaceBind: Promise<Workspace | null> | null =
    workspace === null
      ? null
      : workspaceService
          .bind(workspace)
          .catch(() => workspaceService.get())
          .catch(() => null)

  // Boot skill scan (S-08 R1) and MCP restore (S-07 R8, 宿主接线卡 item 1);
  // same unhandled-rejection silencing as `recovery`.
  const skillsScan: Promise<void> = refreshSkills()
  skillsScan.catch(() => undefined)
  const mcpRestore: Promise<void> = mcp.restore().catch(() => undefined)

  // specs/projects R8a (card P2): the effective host-level binding — the CLI
  // workspace once bound, else the persisted binding from an earlier boot —
  // gets its project ensured (reuse > create; invalid/unreadable → logged
  // skip). Never blocks boot: the chain resolves to void in every case.
  const hostProjectEnsure: Promise<void> = (async () => {
    const binding: Workspace | null =
      workspaceBind !== null
        ? await workspaceBind.catch(() => null)
        : await workspaceService.get().catch(() => null)
    const rootPath = binding?.rootPath ?? null
    if (rootPath === null) return
    await ensureHostDirectoryProject(projects, rootPath, logger)
  })()
  hostProjectEnsure.catch(() => undefined)

  // Boot recovery of interrupted runs (S-10 持久化, E17): running/awaiting
  // runs become failed/INTERRUPTED with their open steps skipped.
  const workflowsRecover: Promise<string[]> = workflows.recover().catch(() => [])

  // DELETE /sessions/:id cascade (宿主接线卡 item 3, S-09 R9 + S-15 R32):
  // after the session itself is gone, drop its session-scope memories and
  // its rollback snapshots. Sequential deletes — the store has no
  // transaction seam; both are keyed deletions of one session's data.
  const onSessionDeleted = async (sessionId: string): Promise<void> => {
    await memory.deleteSessionMemories(sessionId)
    await snapshots.clear(sessionId)
  }

  return { recovery, workspaceBind, skillsScan, mcpRestore, workflowsRecover, hostProjectEnsure, appendSessionEvent, onSessionDeleted }
}
