import {
  MODEL_CATALOG,
  createNodeBackgroundExecPort,
  createNodeExecPort,
  createNodeFsPort,
  createNodeHttpPort,
  createNodeTaskOutputReader,
  createStdLogger,
} from '@infinia/v2-adapters'
import { SessionLogService, SessionService, createSubagentTool, snapshotToChatTools } from '@infinia/v2-agent'
import type { HooksRuntime, McpSessionCallbackSeam, ProjectRulesSource, SessionServiceOptions, SkillService, ToolRegistry } from '@infinia/v2-agent'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ArtifactPort, SnapshotStore, StorePort } from '@infinia/v2-protocol'
import type { TaskRegistrySource } from '@infinia/v2-agent'
import type { ChatPort, EconomyCandidate, Event, Logger, PriceOf } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'

import { createSystemClock } from '../ports/clock.js'
import { createSessionSubagentRunner } from './subagent.js'
import type { SessionSubagentRunner } from './subagent.js'
import { createToolRegistry, registerPlanModeTools } from './tools.js'

/**
 * Agent-stack wiring for the composition root (wiring card): one SQLite
 * store, one session-log service on top of it, and the session orchestrator
 * publishing through the shared event bus. The construction is split out of
 * `compose.ts` so every constructor call stays small (plan §2.3 rule 5).
 */

export interface ServiceWiring {
  /** The session-log store (`infinia.sqlite` under the data directory). */
  store: StorePort
  /** The model port sessions stream against (maybe the no-model placeholder). */
  chat: ChatPort
  /** Live fan-out the session service's `publish` callback feeds. */
  bus: InMemoryEventBus
  /** Workspace root handed to tools and the broker; `null` when unbound.
   * The host-level binding (specs/projects R8); the per-session resolution
   * rides `resolveWorkspaceRoot` (specs/projects R4, card P2). */
  workspaceRoot: string | null
  /**
   * specs/projects R4 (card P2): the per-session workspace-root resolver —
   * the composition root resolves the session's project directory (else the
   * host binding) through `ProjectService.resolveWorkspaceRoot`. Absent →
   * every session sits on `workspaceRoot` (the pre-projects behaviour).
   */
  resolveWorkspaceRoot?: (sessionId: string) => Promise<string | null>
  /** Host environment values the run-command whitelist may pass through. */
  execEnv: Record<string, string>
  /**
   * Card C33〔2026-12-04 补〕: the host data directory — roots the background
   * task logs (`<dataDir>/tasks/<sessionId>/<taskId>.log`). Absent (tests) →
   * a throwaway directory under the OS temp dir.
   */
  dataDir?: string
  /** Card C33: the lazy background-task registry source (see tools.ts). */
  tasks?: TaskRegistrySource
  /** Per-session port factory (R11); takes precedence over `chat`. */
  chatForSession?: (sessionId: string) => ChatPort
  /** R40 chat facts resolver (model compat + default effort); see `SessionServiceOptions`. */
  resolveChatFacts?: SessionServiceOptions['resolveChatFacts']
  /** Sync settings default model (`chat.defaultModelId`) for the R11 precheck. */
  defaultModelId?: () => string | null
  /**
   * specs/subagents R16/R17〔2026-12-26 补〕: the child model chain's host
   * facts — the global 子代理模型 role, the pre-creation resolver, the
   * default model name and the current price lookup of the result cost.
   */
  subagentModeling?: {
    subagentModel: () => string | null
    resolveChat: (modelId: string) => Promise<{ error?: string | undefined; message?: string | undefined }>
    pricing: { priceOf(): Promise<PriceOf> }
    /**
     * specs/economy R4 step ③ / R6 (E5–E7): the automatic step's live facts —
     * the current candidate list (R5) and the R10 local-models switch, both
     * read per delegation so price and setting changes apply next time (R11).
     */
    economy?: {
      candidates: () => Promise<readonly EconomyCandidate[]>
      economyLocalModels: () => boolean
    }
  }
  /**
   * Sync settings default sandbox (`chat.defaultSandbox`, S-14) backing the
   * permission decision and the tool-port pruning of sessions without an
   * explicit sandbox; absent/null falls back to `read-only` in the agent.
   */
  defaultSandbox?: () => 'read-only' | 'workspace-write' | 'full-access' | null
  /** The skill registry the `skill` tool loads bodies from (宿主接线卡). */
  skills: SkillService
  /**
   * The shared dual-write logger (R2.11b): the agent stack logs into the
   * same stderr + JSONL streams as the rest of the host. Absent (direct
   * wiring in tests) a stderr-only logger is used.
   */
  logger?: Logger
  /**
   * The shared tool registry (宿主接线卡 item 1): MCP projections and the
   * session stack must see the same catalog, so the composition root builds
   * it once. Absent → a private registry is built here (tests).
   */
  registry?: ToolRegistry
  /** Attachment/mention expansion (S-01 R24/R25); composition-root loader. */
  attachmentLoader?: SessionServiceOptions['attachmentLoader']
  /** Per-file cap for the loader (S-01 R24/R25). */
  mentionMaxBytes?: number
  /**
   * Per-assembly system prompt source (宿主接线卡 item 2): receives the
   * session id so the memory block can be scoped; forwarded to every turn
   * machine through `SessionServiceOptions`.
   */
  systemPrompt?: SessionServiceOptions['systemPrompt']
  /**
   * Compaction recovery-context provider (S-01 R34 / S-05 R21, card 宿主接线
   * 收尾): the composition root's `createRecoveryContextProvider` over the
   * shared todo store and skill snapshot; forwarded to every turn machine.
   * Absent → summary messages carry no `<recovery-context>` block.
   */
  recoveryContext?: SessionServiceOptions['recoveryContext']
  /**
   * Session snapshot store (S-15 R32, card 快照接线): forwarded to the tool
   * runner so write-effect calls are baselined pre-execution and their
   * `file.changed` frames enter the session log. Absent → no snapshots.
   */
  snapshots?: SnapshotStore
  /**
   * Artifact port (SPEC.md R22〔2026-12-04 补〕, card 大结果落盘): forwarded
   * to the tool runner so over-budget tool output is persisted under
   * `<dataDir>/artifacts/` instead of being lost to trimming.
   */
  artifacts?: ArtifactPort
  /**
   * Hook runtime (specs/hooks/SPEC.md, card C16): the `<dataDir>/hooks.json`
   * definitions plus the node process port, loaded once at boot. Forwarded
   * to the tool runner; absent → the hook steps are skipped without
   * awaiting (R11) and the pipeline behaves exactly as before.
   */
  hooks?: HooksRuntime | undefined
  /**
   * MCP callback seam sink (card MCP 收尾): receives each session's broker
   * and live reads so the composition root's MCP callback glue can attribute
   * sampling/elicitation requests to the owning session.
   */
  onSessionRuntime?: (seam: McpSessionCallbackSeam) => void
  /** S-03 R7/R12: the project rules of the chat sessions (see `project-rules.ts`). */
  projectRules?: ProjectRulesSource
  /** specs/context R25 (上下文设置接线): forwarded to every turn machine. */
  contextPolicy?: SessionServiceOptions['contextPolicy']
  /** specs/context R27 (上下文设置接线): forwarded to every turn machine. */
  compactionChat?: SessionServiceOptions['compactionChat']
  /**
   * R20 宿主接线 (specs/workflow R20〔2026-12-13 补〕): the message entries'
   * budget gate — same policy and usage source as the run gate. compose.ts
   * passes a closure over a holder it assigns after `wireAutomation` built
   * the check. Absent → no gate.
   */
  checkBudget?: () => boolean | Promise<boolean>
}

export interface WiredServices {
  store: StorePort
  logs: SessionLogService
  sessions: SessionService
  logger: Logger
}

/** Builds the log service and the session orchestrator over shared ports. */
export function wireAgentServices(wiring: ServiceWiring): WiredServices {
  const clock = createSystemClock()
  const logger = wiring.logger ?? createStdLogger()
  const store = wiring.store
  const logs = new SessionLogService({ store, clock })
  const registry =
    wiring.registry ??
    createToolRegistry(wiring.execEnv, {
      store,
      clock,
      skills: wiring.skills,
      ...(wiring.tasks === undefined ? {} : { tasks: wiring.tasks }),
    })
  // 子代理 (specs/subagents, card C15): the runner is built once the session
  // service exists; the tools resolver below reads it through this holder so
  // child sessions get their filtered list from the very first request.
  let subagents: SessionSubagentRunner | null = null
  const sessions = new SessionService({
    logs,
    store,
    chat: wiring.chat,
    ...(wiring.chatForSession === undefined ? {} : { chatForSession: wiring.chatForSession }),
    ...(wiring.resolveChatFacts === undefined ? {} : { resolveChatFacts: wiring.resolveChatFacts }),
    ...(wiring.defaultModelId === undefined ? {} : { defaultModelId: wiring.defaultModelId }),
    ...(wiring.defaultSandbox === undefined ? {} : { defaultSandbox: wiring.defaultSandbox }),
    ...(wiring.systemPrompt === undefined ? {} : { systemPrompt: wiring.systemPrompt }),
    ...(wiring.recoveryContext === undefined ? {} : { recoveryContext: wiring.recoveryContext }),
    ...(wiring.attachmentLoader === undefined ? {} : { attachmentLoader: wiring.attachmentLoader }),
    ...(wiring.mentionMaxBytes === undefined ? {} : { mentionMaxBytes: wiring.mentionMaxBytes }),
    ...(wiring.snapshots === undefined ? {} : { snapshots: wiring.snapshots }),
    ...(wiring.artifacts === undefined ? {} : { artifacts: wiring.artifacts }),
    // Card C33〔2026-12-04 补〕: background command registries + the R42
    // completion wake — ports over the data dir (I/O stays in the adapters).
    backgroundExec: createNodeBackgroundExecPort({ root: wiring.dataDir ?? join(tmpdir(), 'infinia-tasks') }),
    taskOutputReader: createNodeTaskOutputReader(),
    ...(wiring.hooks === undefined ? {} : { hooks: wiring.hooks }),
    ...(wiring.onSessionRuntime === undefined ? {} : { onSessionRuntime: wiring.onSessionRuntime }),
    ...(wiring.projectRules === undefined ? {} : { projectRules: wiring.projectRules }),
    // specs/context R25/R27 (上下文设置接线): the live policy read + the
    // compression model's port resolver.
    ...(wiring.contextPolicy === undefined ? {} : { contextPolicy: wiring.contextPolicy }),
    ...(wiring.compactionChat === undefined ? {} : { compactionChat: wiring.compactionChat }),
    ...(wiring.checkBudget === undefined ? {} : { checkBudget: wiring.checkBudget }),
    clock,
    publish: (event: Event) => wiring.bus.publish(event),
    catalog: MODEL_CATALOG,
    logger,
    workspaceRoot: wiring.workspaceRoot,
    ...(wiring.resolveWorkspaceRoot === undefined ? {} : { resolveWorkspaceRoot: wiring.resolveWorkspaceRoot }),
    registry,
    // 宿主接线 (2026-12-04): the registry is shared and MCP projections join it
    // later, so the model-facing list is read from a fresh snapshot every round.
    // 子代理 R12 (2026-12-04): child sessions are filtered to their requested
    // tools by the subagent runner; every other session passes through as-is.
    tools: (sessionId) => {
      const all = snapshotToChatTools(registry.snapshot())
      return subagents?.toolsForSession(sessionId, all) ?? all
    },
    ports: {
      fs: createNodeFsPort(),
      exec: createNodeExecPort(),
      http: createNodeHttpPort(),
      store,
    },
  })
  subagents = createSessionSubagentRunner({
    sessions,
    store,
    registry,
    subscribe: (handler) => wiring.bus.subscribe(handler),
    logger,
    ...(wiring.defaultModelId === undefined ? {} : { defaultModelId: wiring.defaultModelId }),
    ...(wiring.subagentModeling ?? {}),
  })
  // 子代理 R14 (specs/subagents, card C15): the `task` tool joins the shared
  // registry only now that the session stack exists — late registration is
  // fine, the model-facing list re-resolves before every request.
  registry.register(createSubagentTool(subagents))
  // Plan mode (specs/tools/builtin.md 〔2026-12-04 补〕): the enter/exit tools
  // patch the session mode through the orchestrator's normal update path.
  // 子代理 R15 (card C34): task children that inherited a plan-mode parent get
  // a locked port — their exit-plan-mode refuses with PLAN_MODE_LOCKED.
  registerPlanModeTools(registry, {
    portFor: (sessionId) => ({
      get: () => sessions.get(sessionId).mode ?? 'default',
      ...(subagents.isPlanLocked(sessionId) ? { locked: true } : {}),
      set: async (mode) => {
        await sessions.update(sessionId, { mode })
      },
    }),
  })
  return { store, logs, sessions, logger }
}
