import { createNodeFsPort } from '@infinia/v2-adapters'
import type {
  HooksRuntime,
  McpSessionCallbackSeam,
  MemoryService,
  NotificationService,
  ProjectService,
  ProviderService,
  SessionLogService,
  SessionService,
  SettingsService,
  SkillService,
  TaskRegistrySource,
  ToolRegistry,
  WorkspaceService,
} from '@infinia/v2-agent'
import type { ArtifactPort, Clock, ContextSettings, Logger, SnapshotStore, StorePort } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'

import { createAttachmentLoader } from './attachments.js'
import { createEconomyCandidateSource } from './economy-candidates.js'
import { createForwardingChatPort, createNoModelChatPort } from './chat.js'
import { createContextPolicySeam } from './context-policy.js'
import type { ExtensionSettingsRefs } from './extension-settings.js'
import { replyLanguageSectionOf } from './extension-settings.js'
import { wireMemoryExtraction } from './memory-extraction.js'
import type { WiredMemoryExtraction } from './memory-extraction.js'
import { wireUsageAlerts } from './notifications-policy.js'
import { createSystemPromptProvider } from './prompt.js'
import { createRecoveryContextProvider } from './recovery.js'
import { createSessionRootResolvers } from './session-root.js'
import { wireAgentServices } from './services.js'
import { createUsagePricingSource, modelIsListed } from './usage-pricing.js'
import { createProjectRules } from './project-rules.js'

/**
 * The session-stack block of the composition root: the per-assembly system
 * prompt (宿主接线卡 item 2), the compaction recovery-context provider
 * (S-01 R34 / S-05 R21), the attachment/mention loader (S-01 R24/R25) and
 * the `wireAgentServices` call that builds the log service and the session
 * orchestrator. Behaviour-preserving move out of `compose.ts` (same
 * construction order).
 */

export interface AgentStackWiring {
  store: StorePort
  bus: InMemoryEventBus
  /** Bound workspace root; `null` when unbound (uploads, prompt, broker).
   * The static host binding (specs/projects R8); the per-session resolution
   * rides `projectsRef` (specs/projects R4, card P2). */
  workspaceRoot: string | null
  /**
   * specs/projects R4 (card P2): late-bound project service holder — filled
   * in by `compose.ts` once `wireProjects` ran; the resolvers only read it
   * when a session registers or a prompt/mention resolves, long after boot.
   */
  projectsRef: { current: ProjectService | null }
  dataDir: string
  /** Upload store directory the attachment loader reads from (S-01 R24). */
  uploadsDir: string
  snapshots: SnapshotStore
  artifacts: ArtifactPort
  hooks: HooksRuntime | undefined
  logger: Logger
  registry: ToolRegistry
  /** Host environment values the run-command whitelist may pass through. */
  execEnv: Record<string, string>
  /** Card C33: the lazy background-task registry source (see tools.ts). */
  tasks?: TaskRegistrySource
  skills: SkillService
  refreshSkills(): Promise<void>
  memory: MemoryService
  /** Settings document source of the extraction policy (specs/settings R32). */
  settings: SettingsService
  workspaceService: WorkspaceService
  /** Per-session chat port factory source (R11 forwarding). */
  providers: ProviderService
  /** MCP callback seam sink (card MCP 收尾). */
  onSessionRuntime: (seam: McpSessionCallbackSeam) => void
  /** Settings holders kept fresh by every settings patch (S-15 R11 / S-14). */
  defaultModelRef: { current: string | null }
  defaultSandboxRef: { current: 'read-only' | 'workspace-write' | 'full-access' | null }
  /** specs/settings R35 (上下文设置接线): the context group holder. */
  contextSettingsRef: { current: ContextSettings }
  /** specs/settings R37–R40 (card 灰色设置): the ext.* group holders. */
  extensionRefs: ExtensionSettingsRefs
  /** The turn clock and the notification producer behind the usage alerts. */
  clock: Clock
  notifications: NotificationService
  /** R20 宿主接线: the message entries' budget gate (see services.ts). */
  checkBudget?: () => boolean | Promise<boolean>
}

export interface WiredAgentStack {
  logs: SessionLogService
  sessions: SessionService
  /** Auto memory extraction (specs/memory R11, card C29). */
  memoryExtraction: WiredMemoryExtraction
}

export function wireAgentStack(wiring: AgentStackWiring): WiredAgentStack {
  // specs/projects R4 (card P2): the per-session root resolvers — the turn
  // stack falls back to the static binding, the read-side seams to the live
  // one (see session-root.ts).
  const roots = createSessionRootResolvers({
    projectsRef: wiring.projectsRef,
    workspaceService: wiring.workspaceService,
    hostRoot: wiring.workspaceRoot,
  })
  // The per-assembly system prompt (宿主接线卡 item 2): base prompt + skills
  // section + this session's memory block, over the cached skill snapshot.
  // specs/projects R4 (card P2): the memory block keys on the SESSION's root.
  const systemPrompt = createSystemPromptProvider({
    refreshSkills: wiring.refreshSkills,
    skillsPromptSection: () => wiring.skills.skillsPromptSection(),
    promptMemories: (sessionId, workspaceRoot) => wiring.memory.promptMemories(sessionId, workspaceRoot),
    workspaceRoot: (sessionId) => roots.displayRoot(sessionId),
    // specs/settings R39 (card 灰色设置): the 回复语言 directive, read per turn.
    languageSection: () => replyLanguageSectionOf(wiring.extensionRefs.agent.current),
  })

  // The compaction recovery-context block (S-01 R34 / S-05 R21): this
  // session's todo list plus the prompt's skill snapshot, per S-05 R21.
  const recoveryContext = createRecoveryContextProvider({
    refreshSkills: wiring.refreshSkills,
    skills: wiring.skills,
    store: wiring.store,
  })

  // The session stack streams through a per-session forwarding port: every
  // stream resolves the provider configuration from the store with the
  // session's own model (compose/chat.ts). The bare `chat` port below is the
  // placeholder for anything that skips the per-session factory.
  // S-03 R7/R12: the project rules the chat sessions decide by. One table
  // per project root; re-read whenever a session registers.
  const projectRules = createProjectRules({ fs: createNodeFsPort(), logger: wiring.logger })
  // specs/context R25/R27 (上下文设置接线): the settings-derived compaction
  // policy plus the compression model's port, both live reads.
  const contextPolicySeam = createContextPolicySeam({
    contextSettingsRef: wiring.contextSettingsRef,
    providers: wiring.providers,
    quickModel: () => wiring.extensionRefs.models.current.quickModelId,
  })
  const { logs, sessions } = wireAgentServices({
    projectRules,
    store: wiring.store,
    chat: createNoModelChatPort(),
    // R40 (canonical core path): the core stamps the model override's compat
    // rules and default effort itself — same resolution the forwarding port
    // applies, resolved with the session's own model leg.
    resolveChatFacts: async (sessionModel) => {
      const resolved = await wiring.providers.resolveChat(sessionModel)
      if ('error' in resolved) return null
      return {
        compat: resolved.compat,
        ...(resolved.reasoningEffort !== undefined ? { reasoningEffort: resolved.reasoningEffort } : {}),
      }
    },
    bus: wiring.bus,
    workspaceRoot: wiring.workspaceRoot,
    resolveWorkspaceRoot: (sessionId) => roots.turnRoot(sessionId),
    snapshots: wiring.snapshots,
    artifacts: wiring.artifacts,
    hooks: wiring.hooks,
    skills: wiring.skills,
    logger: wiring.logger,
    registry: wiring.registry,
    execEnv: wiring.execEnv,
    dataDir: wiring.dataDir,
    ...(wiring.tasks === undefined ? {} : { tasks: wiring.tasks }),
    // specs/subagents R16/R17〔2026-12-26 补〕: the child model chain's host
    // facts — the live 子代理模型 role, the pre-creation resolver and the
    // current prices behind the result's cost.
    subagentModeling: {
      subagentModel: () => wiring.extensionRefs.models.current.subagentModelId,
      resolveChat: async (modelId: string) => {
        // R16: an unknown id would otherwise resolve through R11's
        // first-configured-provider fallback — refuse it here.
        if (!(await modelIsListed(wiring.providers, modelId))) {
          return { error: 'UNPROCESSABLE_NO_MODEL', message: `no enabled provider lists model '${modelId}'` }
        }
        const resolved = await wiring.providers.resolveChat(modelId)
        return 'error' in resolved ? { error: resolved.error, message: resolved.message } : {}
      },
      pricing: createUsagePricingSource(wiring.providers, () => wiring.defaultModelRef.current),
      // specs/economy R4 step ③ / R6 (E5–E7): the automatic step's live facts
      // — the candidate list rebuilt per delegation over the enabled
      // providers (R5) and the R10 local-models switch, both read live (R11).
      economy: {
        candidates: createEconomyCandidateSource(
          wiring.providers,
          () => wiring.extensionRefs.models.current.economyLocalModels,
        ),
        economyLocalModels: () => wiring.extensionRefs.models.current.economyLocalModels,
      },
    },
    systemPrompt,
    recoveryContext,
    onSessionRuntime: (seam) => {
      // The session's project table is re-read as the session registers, so
      // a rules file edited outside the app applies the next time it opens.
      void projectRules.reload(seam.workspaceRoot())
      wiring.onSessionRuntime(seam)
    },
    chatForSession: (sessionId) =>
      createForwardingChatPort(
        wiring.providers,
        () => {
          try {
            return sessions.get(sessionId).model
          } catch {
            return null
          }
        },
        // specs/settings R38 + R43: the 回退模型, else the 快速模型 role.
        {
          fallbackModel: () =>
            wiring.extensionRefs.retry.current.fallbackModel ?? wiring.extensionRefs.models.current.quickModelId,
        },
      ),
    defaultModelId: () => wiring.defaultModelRef.current,
    defaultSandbox: () => wiring.defaultSandboxRef.current,
    contextPolicy: contextPolicySeam.contextPolicy,
    compactionChat: contextPolicySeam.compactionChat,
    ...(wiring.checkBudget === undefined ? {} : { checkBudget: wiring.checkBudget }),
    attachmentLoader: createAttachmentLoader({
      fs: createNodeFsPort(),
      store: wiring.store,
      uploadsDir: wiring.uploadsDir,
      workspaceRoot: wiring.workspaceRoot,
      // specs/projects R4 (card P2): `@` mentions resolve against the
      // session's own project directory.
      sessionRoot: (sessionId) => roots.displayRoot(sessionId),
    }),
    mentionMaxBytes: 16_384,
  })
  // Auto memory extraction (specs/memory/SPEC.md R11, card C29): terminal turn
  // frames feed the background scheduler; extracted entries land in the same
  // `MemoryService` the API and the prompt block read.
  const memoryExtraction = wireMemoryExtraction({
    bus: wiring.bus,
    store: wiring.store,
    memory: wiring.memory,
    settings: wiring.settings,
    providers: wiring.providers,
    sessions,
    workspaceService: wiring.workspaceService,
    // specs/projects R4 (card P2): a project session's extracted entries and
    // ledger key on ITS project directory, not the process-wide binding.
    rootForSession: (sessionId) => roots.displayRoot(sessionId),
    // specs/settings R43: extraction prefers the 快速模型 role.
    quickModel: () => wiring.extensionRefs.models.current.quickModelId,
    logger: wiring.logger,
  })
  // specs/settings R40 (card 灰色设置): the daily usage reminder — one
  // `usage` notification per day when the tokens cross the threshold.
  wireUsageAlerts({
    bus: wiring.bus,
    clock: wiring.clock,
    notifications: wiring.notifications,
    notificationsRef: wiring.extensionRefs.notifications,
  })
  return { logs, sessions, memoryExtraction }
}
