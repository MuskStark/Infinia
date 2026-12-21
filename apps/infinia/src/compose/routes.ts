import { exportMarkdown, foldEvent } from '@infinia/v2-agent'
import type {
  McpServerService,
  MemoryService,
  NotificationService,
  ProjectService,
  ProviderService,
  SessionLogService,
  SessionService,
  SettingsService,
  SkillService,
  SkillTransferService,
  SuggestEntry,
  UploadService,
  WorkspaceService,
} from '@infinia/v2-agent'
import type { Clock, ContextSettings, Event, SandboxLevel, SessionEventInput, SettingsDocument } from '@infinia/v2-protocol'; import type { CreateMcpServerBody, UpdateMcpServerBody, UpdateSkillBody } from '@infinia/v2-protocol'
import { ApiError } from '@infinia/v2-server'
import type { InMemoryEventBus, RouteDeps } from '@infinia/v2-server'
import type {
  NotificationRouteDeps,
  PageQuery,
  ProjectRoutesDeps,
  ProviderRoutesDeps,
  SessionRoutesDeps,
  SettingsRouteDeps,
} from '@infinia/v2-server'

import { allChanges, paginate } from './changes.js'
import type { ChangeItem } from './changes.js'
import { readExtensionSettings, type ExtensionSettingsRefs } from './extension-settings.js'
// The approval/model facets live beside this module (500-line rule).
import { modelExists, resolveApproval } from './approval-facet.js'
import { ensureHostDirectoryProject } from './projects.js'
import { basenameOf, hasCode, sessionRootOf } from './route-helpers.js'
import { workspaceFacet } from './workspace-facet.js'
import { taskFacet } from './task-routes.js'

/** Route-dep groups reached through `RouteDeps` (the server does not re-export
 * the group interfaces themselves). */
type MemoryRouteDeps = NonNullable<RouteDeps['memory']>
type SkillsRouteDeps = NonNullable<RouteDeps['skills']>
type McpRoutesDeps = NonNullable<RouteDeps['mcp']>
type TaskRoutesDeps = NonNullable<RouteDeps['tasks']>
type TranslateRouteDeps = NonNullable<RouteDeps['translate']>
type SuggestRouteDeps = NonNullable<RouteDeps['suggest']>
type PreviewRouteDeps = NonNullable<RouteDeps['preview']>

/** What `createSuggestSeam` returns (the entry-based model hop of R47). */
interface SuggestSeam {
  suggest(entries: readonly SuggestEntry[], signal: AbortSignal): Promise<{ text: string; modelId: string }>
}

/**
 * HTTP seam adapters for the composition root (wiring card): the S-15 route
 * deps built over the wired agent services. Adapters live here — not in
 * `compose.ts` — so every function stays small (plan §2.3 rule 5). The
 * questions facet reads the Question resources from the session fold and
 * answers through `SessionService.answerQuestion`.
 */

/** Everything the seam adapters need, all built once in `compose.ts`. */
export interface RouteWiring {
  clock: Clock
  logs: SessionLogService
  sessions: SessionService
  /** The project service (specs/projects, card P1): routes + R9/R10 session glue. */
  projects: ProjectService
  providers: ProviderService
  workspace: WorkspaceService
  uploads: UploadService
  notifications: NotificationService
  settings: SettingsService
  /** Sync holder of the settings default model; kept fresh by the patch wrapper. */
  defaultModelRef: { current: string | null }
  /**
   * Sync holder of the settings default sandbox (`chat.defaultSandbox`, S-14);
   * kept fresh by the patch wrapper and read by the session stack (decision,
   * pruning) and the Session resource rendering.
   */
  defaultSandboxRef: { current: SandboxLevel | null }
  /** Sync holder of the `context` group (specs/settings R35); kept fresh by the patch wrapper. */
  contextSettingsRef: { current: ContextSettings }
  /** Sync holders of the ext.* groups (specs/settings R37–R40/R43); patch-fresh. */
  extensionRefs?: ExtensionSettingsRefs
  /** specs/settings R43: the message 翻译 action's service; absent = no route. */
  translate?: TranslateRouteDeps
  /** specs/http R47 (card W-A): the input-suggestion seam; absent = no route. */
  suggest?: SuggestSeam
  /** 数据设置接线卡 (specs/settings R41): re-runs the retention after a patch. */
  applyRetention?: () => Promise<void>
  /**
   * The R35 append → publish pipeline (card 快照接线): writes a service-produced
   * frame (e.g. a revert's `file.changed`) into the session log, folds it into
   * the live state and republishes it on the bus.
   */
  appendSessionEvent: (record: SessionEventInput) => Promise<Event>
  /** The MCP server directory service (宿主接线卡 item 1). */
  mcp: McpServerService
  /** The skill registry service (宿主接线卡 item 1). */
  skills: SkillService
  /** specs/skills R14–R17: import / discover / export. */
  skillTransfer: SkillTransferService
  /** The memory entry service (宿主接线卡 item 1). */
  memory: MemoryService
  /** Marks the skill snapshot fresh after a route-triggered rescan (R1). */
  markSkillsScanned?: (() => void) | undefined
  /** DELETE /sessions/:id cascade (宿主接线卡 item 3): session-scope memories
   * and rollback snapshots, run after the session itself is gone. */
  onSessionDeleted: (sessionId: string) => Promise<void>
  /** Workflow-run approval seam (card R2.8c, S-10): the `POST /approvals/:id`
   * fallback for approvals whose frames live in a run log (id = run id). */
  workflows?: {
    findPendingApproval(approvalId: string): {
      approvalId: string
      runId: string
      stepId: string
      callId: string
      title: string
      reason: string
      command?: string
    } | null
    resolveRunApproval(approvalId: string, decision: 'allow-once' | 'allow-always' | 'deny'): Promise<void>
  }
}

/**
 * The session route deps plus the delete-cascade hook the route layer reads
 * (宿主接线卡 item 3). `SessionRoutesDeps` itself stays untouched — the hook
 * rides along structurally.
 */
export interface SessionRoutesDepsWithCascade extends SessionRoutesDeps {
  onSessionDeleted?: (sessionId: string) => Promise<void>
}

/** Deps of the shared append → fold → publish writer (S-04 R2 order). */
export interface SessionEventWriterDeps {
  logs: SessionLogService
  sessions: SessionService
  /** Live fan-out the appended frame is republished onto. */
  bus: InMemoryEventBus
}

/**
 * The R1.5/R1.6 pipeline for frames produced outside a turn (R35, card 快照
 * 接线): the log assigns `seq`, the fold updates the session's live state
 * (so `GET /workspace/changes` reflects immediately, without a restart) and
 * the event fans out to SSE subscribers. The target session must be known to
 * the orchestrator — unknown ids raise `SESSION_NOT_FOUND`.
 */
export function createSessionEventWriter(
  deps: SessionEventWriterDeps,
): (record: SessionEventInput) => Promise<Event> {
  return async (record) => {
    const state = deps.sessions.get(record.sessionId)
    const seq = await deps.logs.append(record.sessionId, record)
    const event = { ...record, seq } as Event
    foldEvent(state, event)
    deps.bus.publish(event)
    return event
  }
}

/** Session facet: straight delegation plus the R20/R19 adaptations. */
function sessionFacet(wiring: RouteWiring): SessionRoutesDeps['sessions'] {
  const sessions = wiring.sessions
  return {
    // specs/projects R3 (card P1): the optional project rides into the core,
    // which appends the `session.project.set` frame.
    create: (projectId) => sessions.createSession(projectId),
    get: (sessionId) => sessions.get(sessionId),
    list: () => sessions.list(),
    update: (sessionId, patch) => sessions.update(sessionId, patch),
    remove: (sessionId) => sessions.remove(sessionId),
    startTurn: (sessionId, input) => sessions.startTurn(sessionId, input),
    steer: (sessionId, input) => sessions.steer(sessionId, input),
    queue: (sessionId, input) => sessions.queue(sessionId, input),
    cancelTurn: (sessionId) => sessions.cancelTurn(sessionId),
    updateQueuedTurn: (sessionId, turnId, text) => sessions.updateQueuedTurn(sessionId, turnId, text),
    dropQueuedTurn: (sessionId, turnId) => sessions.dropQueuedTurn(sessionId, turnId),
    steerQueuedTurn: (sessionId, turnId) => sessions.steerQueuedTurn(sessionId, turnId),
    editAndResend: (sessionId, turnId, input) => sessions.editAndResend(sessionId, turnId, input),
    // The rendered sandbox default matches what the runtime decides with; the
    // pre-load null falls back to the S-14 default document's value.
    defaultSandbox: () => wiring.defaultSandboxRef.current ?? 'workspace-write',
    clear: async (sessionId) => {
      await sessions.clear(sessionId)
    },
    exportMarkdown: async (sessionId) => {
      const state = sessions.get(sessionId)
      return exportMarkdown(state, {
        title: state.title,
        sessionId,
        generatedAt: new Date(wiring.clock.now()).toISOString(),
      })
    },
  }
}

/**
 * Questions facet (R14/R15, card 提问链路接线): `get` reads the Question
 * resource from the session fold (unknown id → QUESTION_NOT_FOUND); `answer`
 * normalizes the HTTP body (omitted `choiceIds` = none, R15) into the domain
 * answer and delegates to the orchestrator, whose broker raises the coded
 * QUESTION_NOT_FOUND / QUESTION_CONFLICT / INVALID_ANSWER errors the error
 * handler maps to 404/409/400. R42〔2026-12-04 补〕: `answerBatch` normalizes
 * the HTTP batch items the same way (`skipped:true` = no domain answer) and
 * delegates to the orchestrator's all-or-nothing card submission.
 */
export function questionFacet(wiring: Pick<RouteWiring, 'sessions'>): NonNullable<SessionRoutesDeps['questions']> {
  return {
    get: async (questionId) => {
      for (const state of wiring.sessions.list()) {
        const question = state.questions.find((candidate) => candidate.id === questionId)
        if (question !== undefined) return question
      }
      throw new ApiError({
        code: 'QUESTION_NOT_FOUND',
        message: `no question '${questionId}' exists in any session`,
      })
    },
    answer: (questionId, answer) =>
      wiring.sessions.answerQuestion(questionId, {
        choiceIds: answer.choiceIds ?? [],
        ...(answer.text === undefined ? {} : { text: answer.text }),
      }),
    answerBatch: (items) =>
      wiring.sessions.answerQuestionBatch(
        items.map((item) => {
          if (item.skipped === true) return { questionId: item.questionId }
          return {
            questionId: item.questionId,
            answer: {
              choiceIds: item.choiceIds ?? [],
              ...(item.text === undefined ? {} : { text: item.text }),
            },
          }
        }),
      ),
  }
}

/** Settings facet: passthrough reads; patches refresh the settings holders. */
export function settingsFacet(
  settings: SettingsService,
  defaultModelRef: { current: string | null },
  defaultSandboxRef?: { current: SandboxLevel | null },
  contextSettingsRef?: { current: ContextSettings },
  extensionRefs?: ExtensionSettingsRefs,
  afterPatch?: (document: SettingsDocument) => Promise<void>,
): SettingsRouteDeps {
  return {
    get: () => settings.get(),
    patch: async (body) => {
      const document = await settings.patch(body)
      defaultModelRef.current = document.chat.defaultModelId
      if (defaultSandboxRef !== undefined) defaultSandboxRef.current = document.chat.defaultSandbox
      // specs/settings R35 (card 上下文设置接线) + R37–R40 (card 灰色设置):
      // keep the context holder and the four ext.* holders fresh.
      if (contextSettingsRef !== undefined) contextSettingsRef.current = document.context
      if (extensionRefs !== undefined) readExtensionSettings(document, extensionRefs)
      // 数据设置接线卡 (specs/settings R41): the log/archive retention is
      // effective without a restart — a settings change re-runs it.
      if (afterPatch !== undefined) await afterPatch(document)
      return document
    },
  }
}

/** Builds every S-15 route group the composition root hands to `createApp`. */
/** Structural mirror of the server route dep (the dist types may lag). */
interface SearchRouteDeps {
  get(): Promise<import('@infinia/v2-protocol').SettingsDocument>
  fetchImpl?: typeof fetch | undefined
}

export function buildRouteDeps(wiring: RouteWiring): {
  sessions: SessionRoutesDepsWithCascade
  settings: SettingsRouteDeps
  search: SearchRouteDeps
  notifications: NotificationRouteDeps
  providers: ProviderRoutesDeps
  projects: ProjectRoutesDeps
  memory: MemoryRouteDeps
  skills: SkillsRouteDeps
  mcp: McpRoutesDeps
  tasks: TaskRoutesDeps
  translate?: TranslateRouteDeps
  /** specs/http R47 (card W-A): present only when the seam is wired. */
  suggest?: SuggestRouteDeps
  /** specs/http R48 (card W-A): the fold reader rides the session facet. */
  preview: PreviewRouteDeps
} {
  return {
    sessions: {
      sessions: sessionFacet(wiring),
      models: { exists: (modelId) => modelExists(wiring, modelId) },
      approvals: { resolve: resolveApproval(wiring) },
      questions: questionFacet(wiring),
      workspace: workspaceFacet(wiring),
      uploads: {
        save: (input) => wiring.uploads.save({ name: input.name, mediaType: input.mediaType, bytes: input.data }),
        get: (uploadId) => wiring.uploads.get(uploadId),
        remove: (uploadId) => wiring.uploads.remove(uploadId),
      },
      // specs/projects R3/R9 (card P1): the project operations POST /sessions
      // resolves through — existence check, default resolution and pointer.
      projects: {
        get: (projectId) => wiring.projects.get(projectId),
        resolveDefault: () => wiring.projects.resolveDefaultProject(),
        setLastProjectId: (projectId) => wiring.projects.setLastProjectId(projectId),
      },
      onSessionDeleted: wiring.onSessionDeleted,
    },
    // specs/projects (card P1): straight delegation; R1–R9 live in the service.
    projects: {
      list: () => wiring.projects.list(),
      // exactOptionalPropertyTypes: the parsed body's optional `name` rides
      // only when present (the service treats absent = directory basename).
      create: (body) =>
        wiring.projects.create({
          directory: body.directory,
          ...(body.name === undefined ? {} : { name: body.name }),
        }),
      get: (projectId) => wiring.projects.get(projectId),
      rename: (projectId, name) => wiring.projects.rename(projectId, name),
      remove: (projectId, options) => wiring.projects.remove(projectId, options),
    },
    settings: settingsFacet(wiring.settings, wiring.defaultModelRef, wiring.defaultSandboxRef, wiring.contextSettingsRef, wiring.extensionRefs, wiring.applyRetention),
    notifications: {
      list: (query) => wiring.notifications.list(query), markRead: (body) => wiring.notifications.markRead(body),
    },
    providers: {
      isConfigured: () => wiring.providers.isConfigured(),
      list: (query) => wiring.providers.list(query),
      create: (body) => wiring.providers.create(body),
      update: (providerId, body) => wiring.providers.update(providerId, body),
      remove: (providerId) => wiring.providers.remove(providerId),
      test: (providerId, body) => wiring.providers.test(providerId, body),
      models: (providerId, query) => wiring.providers.models(providerId, query),
      previewModels: (providerId) => wiring.providers.previewModels(providerId),
      syncModels: (providerId, body, query) => wiring.providers.syncModels(providerId, body, query),
      addModel: (providerId, body) => wiring.providers.addModel(providerId, body),
      removeModel: (providerId, modelId) => wiring.providers.removeModel(providerId, modelId),
      listAllModels: (query) => wiring.providers.listAllModels(query),
    },
    memory: wiring.memory,
    skills: skillsFacet(wiring),
    mcp: mcpFacet(wiring),
    ...(wiring.translate === undefined ? {} : { translate: wiring.translate }),
    // specs/http R47 (card W-A): the route derives the entries from the
    // session facet's fold and hands them to the entry-based seam.
    ...(wiring.suggest === undefined ? {} : { suggest: { sessions: sessionFacet(wiring), suggest: wiring.suggest.suggest } }),
    // specs/http R48 (card W-A): the preview route reads the same fold.
    preview: { sessions: sessionFacet(wiring) },
    tasks: taskFacet(wiring),
    // specs/settings R34 〔2026-12-13 补 · 代码审查〕: the web-search adapter
    // route reads the settings document live (the enabled toggle applies
    // without a restart).
    search: { get: () => wiring.settings.get() },
  }
}

/**
 * Skills facet (宿主接线卡 item 1, S-08 接口表): straight delegation; every
 * list request rescans inside the service (R1) and marks the composition
 * root's cache fresh so the per-turn assembly does not rescan again (see
 * `markSkillsScanned`).
 */
function skillsFacet(wiring: RouteWiring): SkillsRouteDeps {
  return {
    list: async (query) => {
      const page = await wiring.skills.list(query)
      wiring.markSkillsScanned?.()
      return page
    },
    update: (id, body: UpdateSkillBody) => wiring.skills.setEnabled(id, body.enabled),
    remove: (id) => wiring.skills.uninstall(id),
    transfer: {
      importDirectory: (directory) => wiring.skillTransfer.importDirectory(directory),
      discoverExternal: () => wiring.skillTransfer.discoverExternal(),
      exportEnabled: (directory) => wiring.skillTransfer.exportEnabled(directory),
    },
  }
}

/**
 * MCP facet (宿主接线卡 item 1, S-07 路由表): the route layer parses the CRUD
 * bodies before calling in, so the casts below only re-narrow what the
 * schemas already validated. The service publishes `mcp.server.updated`
 * frames onto the bus itself (constructor `publish`), so the facet returns
 * just the resource. Card R6.5 (S-07 R28/R29): the call passes the
 * App-forwarding fields through and the union reaches the route untouched;
 * the resource read and the ask answer delegate directly.
 */
function mcpFacet(wiring: RouteWiring): McpRoutesDeps {
  return {
    list: (query) => wiring.mcp.list(query),
    create: async (body) => (await wiring.mcp.create(body as CreateMcpServerBody)).server,
    update: async (serverId, body) =>
      (await wiring.mcp.update(serverId, body as UpdateMcpServerBody)).server,
    remove: async (serverId) => {
      await wiring.mcp.remove(serverId)
    },
    test: (serverId) => wiring.mcp.test(serverId),
    tools: (serverId, query: PageQuery) => wiring.mcp.tools(serverId, query),
    // 〔2026-12-03 补〕: the route-invoked call registers no session owner, so
    // sampling/elicitation during it is refused/cancelled (card MCP 收尾).
    // Card R6.5: with `sessionId` the R28 session-permission flow decides.
    call: (serverId, body) =>
      wiring.mcp.callTool(serverId, body.name, body.arguments ?? {}, {
        ...(body.sessionId !== undefined ? { sessionId: body.sessionId } : {}),
        ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
      }),
    readResource: (serverId, body) => wiring.mcp.readResource(serverId, body.uri),
    resolveAppApproval: (approvalId, body) => wiring.mcp.resolveAppApproval(approvalId, body.decision),
  }
}
