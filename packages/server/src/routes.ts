import type { FastifyInstance } from 'fastify'

import { registerAccountRoutes } from './routes/account.js'
import type { AccountRouteDeps } from './routes/account.js'
import { registerApprovalRoutes } from './routes/approvals.js'
import type { SessionRoutesDeps } from './routes/helpers.js'
import type { LogRouteDeps } from './routes/logs.js'
import { registerLogsRoutes } from './routes/logs.js'
import type { MemoryRouteDeps } from './routes/memory.js'
import { registerMemoryRoutes } from './routes/memory.js'
import type { McpRoutesDeps } from './routes/mcp.js'
import { registerMcpRoutes } from './routes/mcp.js'
import type { NotificationRouteDeps } from './routes/notifications.js'
import { registerNotificationsRoutes } from './routes/notifications.js'
import type { ProviderRoutesDeps } from './routes/providers.js'
import { registerProviderRoutes } from './routes/providers.js'
import type { ProjectRoutesDeps } from './routes/projects.js'
import { registerProjectRoutes } from './routes/projects.js'
import type { SkillsRouteDeps } from './routes/skills.js'
import { registerSkillsRoutes } from './routes/skills.js'
import { registerStoreRoutes } from './routes/store.js'
import type { StoreRouteDeps } from './routes/store.js'
import type { ScheduleRoutesDeps } from './routes/schedules.js'
import { registerScheduleRoutes } from './routes/schedules.js'
import type { WebhookRoutesDeps } from './routes/webhooks.js'
import { registerWebhookRoutes } from './routes/webhooks.js'
import type { SettingsRouteDeps } from './routes/settings.js'
import { registerSettingsRoutes } from './routes/settings.js'
import type { SearchRouteDeps } from './routes/search.js'
import { registerSearchRoute } from './routes/search.js'
import type { ToolCatalogRouteDeps } from './routes/tools.js'
import { registerToolCatalogRoute } from './routes/tools.js'
import type { DataRouteDeps } from './routes/data.js'
import { registerDataRoutes } from './routes/data.js'
import { registerSessionRoutes } from './routes/sessions.js'
import { registerTaskRoutes } from './routes/tasks.js'
import type { TaskRoutesDeps } from './routes/tasks.js'
import type { WorkflowRoutesDeps } from './routes/workflows.js'
import { registerWorkflowRoutes } from './routes/workflows.js'
import type { WorkflowAssistRouteDeps } from './routes/workflow-assist.js'
import { registerWorkflowAssistRoute } from './routes/workflow-assist.js'
import type { EventReplay, EventReplayTruncated, EventSubscribe } from './sse.js'
import { registerEventRoutes } from './sse.js'
import { registerUploadRoutes } from './routes/uploads.js'
import type { UpdateRouteDeps } from './routes/updates.js'
import { registerUpdatesRoutes } from './routes/updates.js'
import type { TranslateRouteDeps } from './routes/translate.js'
import { registerTranslateRoutes } from './routes/translate.js'
import type { PreviewRouteDeps } from './routes/preview.js'
import { registerPreviewRoutes } from './routes/preview.js'
import type { SuggestRouteDeps } from './routes/suggest.js'
import { registerSuggestRoutes } from './routes/suggest.js'
import type { UsagePricingSource, UsageRouteDeps } from './routes/usage.js'
import { registerUsageRoutes } from './routes/usage.js'
import { registerWorkspaceRoutes } from './routes/workspace.js'

/**
 * Route registration for `/api/v1` (S-15 route table). `createApp` calls this
 * after auth/CORS/static are in place; later route cards (R2.2, R2.5, R2.7,
 * …) add their domain routes here, in front of the SPA fallback.
 */

export interface RouteDeps {
  /** Service version reported by `GET /api/v1/health`. */
  version: string
  /**
   * 〔2026-12-30 补 · 安全审查，specs/http RULES R54〕`launchProof` carried by
   * the 200 health answer when a desktop launch nonce is configured
   * (`HMAC-SHA256(token, nonce)`, precomputed); absent for plain CLI `serve`.
   */
  launchProof?: string
  /** Log-backed replay behind `Last-Event-ID` (plan §3.3). */
  replay: EventReplay
  /** True when a replay cannot be complete (the bounded event log, R46). */
  replayTruncated?: EventReplayTruncated
  /** Live-event subscription; returns the unsubscribe handle. */
  subscribe: EventSubscribe
  /** SSE heartbeat interval in milliseconds; defaults to `DEFAULT_HEARTBEAT_MS`. */
  heartbeatMs?: number
  /** Per-connection bound of frames queued under backpressure (R46). */
  maxPausedBytes?: number
  // --- added by R2.11a (settings & notifications, S-14) ----------------------
  /** Settings service; routes register only when present. */
  settings?: SettingsRouteDeps
  /** Web-search adapter (specs/settings R34); registers when present. */
  search?: SearchRouteDeps
  // --- added by card W6 (tool catalog, specs/http 工具〔2026-12-15 补〕) --------
  /** Workflow tool-node catalog source; registers when present. */
  tools?: ToolCatalogRouteDeps
  // --- 数据设置接线卡 (specs/settings R41, 2026-12-13 补) ----------------------
  /** Data maintenance + backup-target services; registers when present. */
  data?: DataRouteDeps
  /** Notification service; routes register only when present. */
  notifications?: NotificationRouteDeps
  // --- added by R2.1b (session domain, S-15) ---------------------------------
  /** Session-domain services; routes register only when present. */
  sessions?: SessionRoutesDeps
  // --- added by specs/projects (card P1) ---------------------------------------
  /** Project services; routes register only when present. */
  projects?: ProjectRoutesDeps
  // --- added by the provider-configuration card (S-15 提供商, R23/R24) --------
  /** Provider configuration service; routes register only when present. */
  providers?: ProviderRoutesDeps
  // --- added by R2.7 (S-09 memory) --------------------------------------------
  /** Memory entry service; routes register only when present. */
  memory?: MemoryRouteDeps
  // --- added by R2.6 (S-08 skills) ---------------------------------------------
  /** Skill registry service; routes register only when present. */
  skills?: SkillsRouteDeps
  // --- added by R2.4 (S-07 MCP client) ------------------------------------------
  /** MCP server directory service; routes register only when present. */
  mcp?: McpRoutesDeps
  // --- added by the workflow/schedule interface card (S-10/S-11 + R21/R22) -----
  /** Workflow engine service; routes register only when present. */
  workflows?: WorkflowRoutesDeps
  // --- added by card E5a (ui-workflow R30, AI 搭建〔2026-12-15 补〕) ------------
  /** The workflow authoring stream; registers when present. */
  workflowAssist?: WorkflowAssistRouteDeps
  /** Schedule service; routes register only when present. */
  schedules?: ScheduleRoutesDeps
  // --- added by card W2 (webhook triggers, S-11 R17/R18〔2026-12-14 补〕) --------
  /** Webhook service; routes register only when present. */
  webhooks?: WebhookRoutesDeps
  // --- added by R2.11b (logs & updates, S-14) ----------------------------------
  /** Log reader service; routes register only when present. */
  logs?: LogRouteDeps
  /** Update service; routes register only when present. */
  updates?: UpdateRouteDeps
  // --- added by the usage-aggregation card (GET /usage,〔2026-12-03 补〕) --------
  /** Token-usage aggregation service; routes register only when present. */
  usage?: UsageRouteDeps
  /** 〔2026-12-26 补〕S-15 R52: current model prices for the usage reads (registered when wired). */
  usagePricing?: UsagePricingSource
  /** 〔2026-12-13 补〕the message 翻译 action (specs/settings R43); registered when wired. */
  translate?: TranslateRouteDeps
  // --- added by card W-A (specs/http R47/R48, 2026-12-15 补) -------------------
  /** The composer suggestion service (快速模型 → 默认模型); registers when wired. */
  suggest?: SuggestRouteDeps
  /** The session-preview fold reader (specs/web R162's data path); registers when wired. */
  preview?: PreviewRouteDeps
  // --- added by card C33 (background tasks, specs/http R44) ---------------------
  /** Session task hub; routes register only when present. */
  tasks?: TaskRoutesDeps
  // --- added by R10.17 (local account & store, S-24/S-12) ------------------------
  /** Local account service; routes register only when present. */
  account?: AccountRouteDeps
  /** Local store services; routes register only when present. */
  store?: StoreRouteDeps
}

export function registerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  // 〔2026-12-30 补 · 安全审查，specs/http RULES R54〕 the proof rides the
  // bearer-exempt answer only when a desktop launch nonce is configured; the
  // response never carries the nonce or the token itself.
  app.get('/api/v1/health', async () => ({
    status: 'ok',
    version: deps.version,
    ...(deps.launchProof === undefined ? {} : { launchProof: deps.launchProof }),
  }))

  registerEventRoutes(app, {
    replay: deps.replay,
    ...(deps.replayTruncated === undefined ? {} : { replayTruncated: deps.replayTruncated }),
    subscribe: deps.subscribe,
    ...(deps.heartbeatMs === undefined ? {} : { heartbeatMs: deps.heartbeatMs }),
    ...(deps.maxPausedBytes === undefined ? {} : { maxPausedBytes: deps.maxPausedBytes }),
  })

  // R2.11a (S-14): settings & notifications (registered when wired).
  if (deps.settings !== undefined) registerSettingsRoutes(app, deps.settings)
  if (deps.search !== undefined) registerSearchRoute(app, deps.search)
  // Card W6 (specs/http 工具〔2026-12-15 补〕): the workflow tool-node catalog
  // behind GET /api/v1/tools/catalog (registered when wired).
  if (deps.tools !== undefined) registerToolCatalogRoute(app, deps.tools)
  // 数据设置接线卡 (specs/settings R41): backup/restore, export/import,
  // maintenance and the WebDAV/坚果云 targets (registered when wired).
  if (deps.data !== undefined) registerDataRoutes(app, deps.data)
  if (deps.notifications !== undefined) registerNotificationsRoutes(app, deps.notifications)

  // R2.1b (S-15): session domain — sessions, approvals/questions, workspace,
  // uploads (registered when wired).
  if (deps.sessions !== undefined) {
    registerSessionRoutes(app, deps.sessions)
    registerApprovalRoutes(app, deps.sessions)
    registerWorkspaceRoutes(app, deps.sessions)
    registerUploadRoutes(app, deps.sessions)
  }

  // Provider configuration card (S-15 提供商 + GET /models, R23/R24).
  if (deps.providers !== undefined) registerProviderRoutes(app, deps.providers)

  // specs/projects (card P1): project list/create/get/rename/delete (when
  // wired; project changes publish no SSE events per R11).
  if (deps.projects !== undefined) registerProjectRoutes(app, deps.projects)

  // R2.7 (S-09): memory list/create/patch/delete (registered when wired).
  if (deps.memory !== undefined) registerMemoryRoutes(app, deps.memory)

  // R2.6 (S-08): skills list / enable-disable / uninstall (registered when wired).
  if (deps.skills !== undefined) registerSkillsRoutes(app, deps.skills)

  // R2.4 (S-07): MCP server CRUD, test probe and tools listing (registered
  // when wired).
  if (deps.mcp !== undefined) registerMcpRoutes(app, deps.mcp)

  // Workflow & schedule interface card (S-10/S-11): workflow/template/run
  // routes and schedule list/create/enable-disable/fire (registered when
  // wired; the composition root provides the agent workflow engine).
  if (deps.workflows !== undefined) registerWorkflowRoutes(app, deps.workflows)
  // Card E5a (ui-workflow R30): the AI 搭建 stream behind POST
  // /api/v1/workflows/assist (registered when wired; token like every route).
  if (deps.workflowAssist !== undefined) registerWorkflowAssistRoute(app, deps.workflowAssist)
  if (deps.schedules !== undefined) registerScheduleRoutes(app, deps.schedules)
  // Card W2 (S-11 R17/R18): webhook-trigger CRUD, the delivery ledgers and
  // the unauthenticated inbound hook (registered when wired).
  if (deps.webhooks !== undefined) registerWebhookRoutes(app, deps.webhooks)

  // R2.11b (S-14): log reading (INVALID_QUERY on malformed query, S-14 R24)
  // and the update status/install pair (registered when wired).
  if (deps.logs !== undefined) registerLogsRoutes(app, deps.logs)
  if (deps.updates !== undefined) registerUpdatesRoutes(app, deps.updates)

  // Usage aggregation (GET /usage,〔2026-12-03 补〕): day/model token totals
  // folded from the session logs (registered when wired).
  if (deps.usage !== undefined) registerUsageRoutes(app, deps.usage, deps.usagePricing)
  if (deps.translate !== undefined) registerTranslateRoutes(app, deps.translate)
  // Card W-A (specs/http R47/R48): the composer suggestion route and the
  // session-preview route (both registered when wired).
  if (deps.suggest !== undefined) registerSuggestRoutes(app, deps.suggest)
  if (deps.preview !== undefined) registerPreviewRoutes(app, deps.preview)

  // Card C33 (specs/http R44): background-task list + output slice (registered
  // when the composition root wires the session task hub).
  if (deps.tasks !== undefined) registerTaskRoutes(app, deps.tasks)

  // R10.17 (S-24/S-12): local account state routes and the store catalog /
  // install / config routes (registered when the composition root wires the
  // local account and store services).
  if (deps.account !== undefined) registerAccountRoutes(app, deps.account)
  if (deps.store !== undefined) registerStoreRoutes(app, deps.store)
}
