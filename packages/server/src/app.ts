import Fastify from 'fastify'

import type { FastifyInstance } from 'fastify'

import { addBearerAuth, addHostGuard } from './auth.js'
import { isApiRequestPath } from './api-path.js'
import { addCors } from './cors.js'
import { ApiError, installErrorHandler, sendError } from './errors.js'
import { launchHealthProof } from './launch-proof.js'
import { registerRoutes } from './routes.js'
import type { AccountRouteDeps } from './routes/account.js'
import type { SessionRoutesDeps } from './routes/helpers.js'
import type { TaskRoutesDeps } from './routes/tasks.js'
import type { LogRouteDeps } from './routes/logs.js'
import type { MemoryRouteDeps } from './routes/memory.js'
import type { McpRoutesDeps } from './routes/mcp.js'
import type { NotificationRouteDeps } from './routes/notifications.js'
import type { ProviderRoutesDeps } from './routes/providers.js'
import type { ProjectRoutesDeps } from './routes/projects.js'
import type { ScheduleRoutesDeps } from './routes/schedules.js'
import type { SettingsRouteDeps } from './routes/settings.js'
import type { SearchRouteDeps } from './routes/search.js'
import type { ToolCatalogRouteDeps } from './routes/tools.js'
import type { DataRouteDeps } from './routes/data.js'
import type { SkillsRouteDeps } from './routes/skills.js'
import type { StoreRouteDeps } from './routes/store.js'
import type { UpdateRouteDeps } from './routes/updates.js'
import type { UsagePricingSource, UsageRouteDeps } from './routes/usage.js'
import type { TranslateRouteDeps } from './routes/translate.js'
import type { PreviewRouteDeps } from './routes/preview.js'
import type { SuggestRouteDeps } from './routes/suggest.js'
import type { WebhookRoutesDeps } from './routes/webhooks.js'
import type { WorkflowRoutesDeps } from './routes/workflows.js'
import type { WorkflowAssistRouteDeps } from './routes/workflow-assist.js'
import type { EventReplay, EventReplayTruncated, EventSubscribe } from './sse.js'
import { isSpaDocumentPath, registerStaticHosting } from './static.js'

export interface CreateAppOptions {
  /** Bearer token required on every `/api/v1` route except health (S-15 R1). */
  token: string
  /** Log-backed replay behind `Last-Event-ID` (plan §3.3); injected by the composition root. */
  replay: EventReplay
  /** True when a replay cannot be complete (the bounded event log, R46). */
  replayTruncated?: EventReplayTruncated
  /** Live-event subscription; returns the unsubscribe handle. */
  subscribe: EventSubscribe
  /** Service version reported by `GET /api/v1/health`; `0.0.0` by default. */
  version?: string
  /**
   * 〔2026-12-30 补 · 安全审查，specs/http RULES R54〕per-launch nonce from the
   * desktop supervisor (`INFINIA_LAUNCH_NONCE`): when set, `GET /api/v1/health`
   * answers its 200 with `launchProof = HMAC-SHA256(token, nonce)` so the
   * supervisor can anchor readiness to THIS child (specs/desktop R2). Unset
   * for plain CLI `serve` — the health response keeps its legacy shape.
   */
  launchNonce?: string
  /** Extra exact CORS origins beyond the loopback + `app://shell` defaults (§3.1). */
  extraOrigins?: readonly string[]
  /** Directory hosted as the static web bundle with SPA fallback; omitted = no static. */
  staticDir?: string
  /**
   * Whether hosted HTML carries the host token in `window.__INFINIA__` (default
   * `true`). Must be `false` on a non-loopback bind: the page is served
   * without authentication, so anyone who can reach the port could read the
   * token; such a deployment is API-only behind the `Authorization` header.
   */
  hostTokenInHtml?: boolean
  /** SSE heartbeat interval in milliseconds; 15000 by default. */
  heartbeatMs?: number
  /** Per-connection bound of SSE frames queued under backpressure (R46). */
  maxPausedBytes?: number
  // --- route services (wiring card): each group registers only when present ---
  /** Session-domain services (sessions/models/approvals/workspace/uploads). */
  sessions?: SessionRoutesDeps
  /** Settings service (S-14). */
  settings?: SettingsRouteDeps
  /** Web-search adapter (specs/settings R34); registers when present. */
  search?: SearchRouteDeps
  /** Tool catalog (specs/http 工具〔2026-12-15 补 · 卡 W6〕); registers when present. */
  tools?: ToolCatalogRouteDeps
  /** Data maintenance + backup targets (specs/settings R41); registers when present. */
  data?: DataRouteDeps
  /** Notification service (S-14). */
  notifications?: NotificationRouteDeps
  /** Provider configuration service (S-15 提供商). */
  providers?: ProviderRoutesDeps
  // --- specs/projects (card P1): the project-domain routes --------------------
  /** Project service (specs/projects). */
  projects?: ProjectRoutesDeps
  // --- 宿主接线卡: the three remaining RouteDeps groups (S-07/S-08/S-09) ---
  /** Memory entry service (S-09). */
  memory?: MemoryRouteDeps
  /** Skill registry service (S-08). */
  skills?: SkillsRouteDeps
  /** MCP server directory service (S-07). */
  mcp?: McpRoutesDeps
  /** Workflow engine service (S-10/S-11, card R2.8c). */
  workflows?: WorkflowRoutesDeps
  /** AI 搭建 stream (ui-workflow R30〔2026-12-15 补 · 卡 E5a〕); registers when present. */
  workflowAssist?: WorkflowAssistRouteDeps
  /** Schedule service (S-11, card R2.9 host wiring): list/create/patch/fire/delete. */
  schedules?: ScheduleRoutesDeps
  /** Webhook triggers (S-11 R17/R18〔2026-12-14 补〕, card W2); registers when present. */
  webhooks?: WebhookRoutesDeps
  // --- R2.11b (S-14): logs & updates -------------------------------------------
  /** Log reader service (S-14 R23). */
  logs?: LogRouteDeps
  /** Update service (S-14 R27–R30). */
  updates?: UpdateRouteDeps
  // --- 收尾卡 item 1 (GET /usage,〔2026-12-03 补〕) -----------------------------
  /** Token-usage aggregation service (S-15「系统」); registers `GET /api/v1/usage`. */
  usage?: UsageRouteDeps
  /** 〔2026-12-26 补〕S-15 R52: current model prices for `GET /usage` (cost rows). */
  usagePricing?: UsagePricingSource
  /** specs/http R45: the message footer's translate seam. */
  translate?: TranslateRouteDeps
  // --- card W-A (specs/http R47/R48) -------------------------------------------
  /** The composer suggestion seam (specs/http R47); registers when present. */
  suggest?: SuggestRouteDeps
  /** The session-preview fold reader (specs/http R48); registers when present. */
  preview?: PreviewRouteDeps
  // --- card C33 (background tasks, specs/http R44) ------------------------------
  /** Session task hub; registers the task list/output routes when present. */
  tasks?: TaskRoutesDeps
  // --- R10.17 (local account & store, S-24/S-12) --------------------------------
  /** Local account service; registers the account routes when present. */
  account?: AccountRouteDeps
  /** Local store services; registers the store routes when present. */
  store?: StoreRouteDeps
}

/**
 * Builds the HTTP/SSE host (card R2.1): error envelope handler, CORS, bearer
 * auth, `GET /api/v1/health`, `GET /api/v1/events`, optional static hosting
 * with SPA fallback, and the route extension point for later cards. The
 * instance is returned unbooted — routes may still be added by tests and
 * future composition; `inject`/`listen` boot it.
 */
export function createApp(options: CreateAppOptions): FastifyInstance {
  const app = Fastify({ logger: false })

  installErrorHandler(app)
  // CORS first so preflight requests are answered before the auth hook runs
  // (preflights never carry the bearer token).
  addCors(app, options.extraOrigins ?? [])
  // A deployment that serves the host token in its pages (a loopback bind)
  // answers loopback names only; see `addHostGuard`.
  if (options.hostTokenInHtml !== false) addHostGuard(app)
  addBearerAuth(app, options.token)

  const staticHosted = options.staticDir !== undefined
  if (options.staticDir !== undefined) {
    registerStaticHosting(app, options.staticDir, options.hostTokenInHtml === false ? null : options.token)
  }

  registerRoutes(app, {
    version: options.version ?? '0.0.0',
    // Precomputed once at creation: the exempt health route stays cheap (R54).
    ...(options.launchNonce === undefined
      ? {}
      : { launchProof: launchHealthProof(options.token, options.launchNonce) }),
    replay: options.replay,
    ...(options.replayTruncated === undefined ? {} : { replayTruncated: options.replayTruncated }),
    subscribe: options.subscribe,
    ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
    ...(options.maxPausedBytes === undefined ? {} : { maxPausedBytes: options.maxPausedBytes }),
    ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.search === undefined ? {} : { search: options.search }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.data === undefined ? {} : { data: options.data }),
    ...(options.notifications === undefined ? {} : { notifications: options.notifications }),
    ...(options.providers === undefined ? {} : { providers: options.providers }),
    ...(options.projects === undefined ? {} : { projects: options.projects }),
    ...(options.memory === undefined ? {} : { memory: options.memory }),
    ...(options.skills === undefined ? {} : { skills: options.skills }),
    ...(options.mcp === undefined ? {} : { mcp: options.mcp }),
    ...(options.workflows === undefined ? {} : { workflows: options.workflows }),
    ...(options.workflowAssist === undefined ? {} : { workflowAssist: options.workflowAssist }),
    ...(options.schedules === undefined ? {} : { schedules: options.schedules }),
    ...(options.webhooks === undefined ? {} : { webhooks: options.webhooks }),
    ...(options.logs === undefined ? {} : { logs: options.logs }),
    ...(options.updates === undefined ? {} : { updates: options.updates }),
    ...(options.usage === undefined ? {} : { usage: options.usage }),
    ...(options.usagePricing === undefined ? {} : { usagePricing: options.usagePricing }),
    ...(options.translate === undefined ? {} : { translate: options.translate }),
    ...(options.suggest === undefined ? {} : { suggest: options.suggest }),
    ...(options.preview === undefined ? {} : { preview: options.preview }),
    ...(options.tasks === undefined ? {} : { tasks: options.tasks }),
    ...(options.account === undefined ? {} : { account: options.account }),
    ...(options.store === undefined ? {} : { store: options.store }),
  })

  app.setNotFoundHandler((request, reply) => {
    const isApi = isApiRequestPath(request.url)
    const isDocumentRequest =
      (request.method === 'GET' || request.method === 'HEAD') && !isApi
    // §9.4 fix 1: only extension-less document paths fall back to index.html;
    // a missing asset (`/assets/<hash>.js`) 404s instead of returning HTML.
    if (staticHosted && isDocumentRequest && isSpaDocumentPath(request.url)) {
      reply.sendFile('index.html')
      return
    }
    sendError(
      reply,
      new ApiError({
        // Unmatched routes are outside the S-15 resource table; the code is
        // named to land in the `*_NOT_FOUND` → 404 namespace (S-15 R4).
        code: 'ROUTE_NOT_FOUND',
        message: `No route for ${request.method} ${request.url}`,
      }),
    )
  })

  return app
}
