import { createAccountApi, type AccountApi } from './account.js'
import { createDataApi, type DataApi } from './data.js'
import { createApprovalsApi, type ApprovalsApi } from './approvals.js'
import { createHealthApi, type HealthApi } from './health.js'
import type { ApiContext } from './http.js'
import { createMcpApi, type McpApi } from './mcp.js'
import { createProjectsApi, type ProjectsApi } from './projects.js'
import { createProvidersApi, type ProvidersApi } from './providers.js'
import { createWorkflowsApi, type WorkflowsApi } from './workflows.js'
import { createSchedulesApi, type SchedulesApi } from './schedules.js'
import { createWebhooksApi, type WebhooksApi } from './webhooks.js'
import { createSessionsApi, type SessionsApi } from './sessions.js'
import { createTasksApi, type TasksApi } from './tasks.js'
import { createSettingsApi, type SettingsApi } from './settings.js'
import { createSkillsApi, type SkillsApi } from './skills.js'
import { createToolsApi, type ToolsApi } from './tools.js'
import { createStoreApi, type StoreApi } from './store.js'
import { createSystemApi, type SystemApi } from './system.js'
import { createUploadsApi, type UploadsApi } from './uploads.js'
import { createWorkspaceApi, type WorkspaceApi } from './workspace.js'

/**
 * The API client surface (card F0.3): one factory, one group per protocol
 * resource. Every group's functions come from `@infinia/v2-protocol` schemas;
 * all failures surface as `ApiError`.
 */

export interface CreateApiOptions {
  /** Injectable fetch — the client never touches a global fetch. */
  fetch: typeof fetch
  /** Server origin, e.g. `http://127.0.0.1:8787`; a base path is preserved. */
  baseUrl: string
  /** Bearer token; empty or omitted sends no Authorization header (R1). */
  token?: string | undefined
  /** Called before the ApiError is thrown whenever a route answers 401. */
  onUnauthorized?: (() => void) | undefined
}

export type Api = {
  health: HealthApi
  sessions: SessionsApi
  /** Data maintenance + backup targets (specs/settings R41). */
  data: DataApi
  approvals: ApprovalsApi
  workspace: WorkspaceApi
  uploads: UploadsApi
  workflows: WorkflowsApi
  schedules: SchedulesApi
  /** Webhook triggers (S-11 R17/R18〔2026-12-14 补〕, card W2). */
  webhooks: WebhooksApi
  providers: ProvidersApi
  projects: ProjectsApi
  mcp: McpApi
  skills: SkillsApi
  /** Tool catalog (specs/http 工具〔2026-12-15 补 · 卡 W6〕). */
  tools: ToolsApi
  settings: SettingsApi
  system: SystemApi
  tasks: TasksApi
  account: AccountApi
  store: StoreApi
}

export function createApi(options: CreateApiOptions): Api {
  const ctx: ApiContext = {
    fetchImpl: options.fetch,
    baseUrl: options.baseUrl,
    token: options.token ?? '',
    onUnauthorized: options.onUnauthorized,
  }
  return {
    health: createHealthApi(ctx),
    sessions: createSessionsApi(ctx),
    data: createDataApi(ctx),
    approvals: createApprovalsApi(ctx),
    workspace: createWorkspaceApi(ctx),
    uploads: createUploadsApi(ctx),
    workflows: createWorkflowsApi(ctx),
    schedules: createSchedulesApi(ctx),
    webhooks: createWebhooksApi(ctx),
    providers: createProvidersApi(ctx),
    projects: createProjectsApi(ctx),
    mcp: createMcpApi(ctx),
    skills: createSkillsApi(ctx),
    tools: createToolsApi(ctx),
    settings: createSettingsApi(ctx),
    tasks: createTasksApi(ctx),
    system: createSystemApi(ctx),
    account: createAccountApi(ctx),
    store: createStoreApi(ctx),
  }
}
