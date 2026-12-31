import type { StorePort } from '@infinia/v2-protocol'

import type {
  AccountService,
  CatalogFetcher,
  McpServerService,
  MemoryService,
  PackageInstaller,
  PluginStoreService,
  ProjectService,
  ProviderService,
  ScheduleService,
  SessionService,
  SessionState,
  SkillService,
  StoreConfigSource,
  ToolRegistry,
  UpdateBridge,
  UsageService,
  WorkflowService,
} from '@infinia/v2-agent'
import type {
  AccountState,
  Event,
  SessionEventInput,
  SnapshotStore,
  StoreConfig,
  Workspace,
} from '@infinia/v2-protocol'
import type { FastifyInstance, InMemoryEventBus, UsagePricingSource } from '@infinia/v2-server'

import type { LogsUpdatesWired } from './logs-updates.js'
import type { ProviderSeedOutcome } from './provider.js'

/**
 * What the composition root takes and returns. The types live apart from
 * `compose.ts` so the root stays a sequence of wiring blocks.
 */

export interface ComposeOptions {
  /** Listen port; CLI `--port`, else `INFINIA_PORT`, else 24058 (plan D-7). */
  port?: number
  /** Bind address; CLI `--host`, else loopback `127.0.0.1` (plan §3.1). */
  host?: string
  /** CLI `--allow-remote`: confirms a non-loopback `host` (specs/cli R3). */
  allowRemote?: boolean
  /** Data directory; CLI `--data-dir`, else `$XDG_DATA_HOME` or `~/.local/share/infinia`. */
  dataDir?: string
  /** Workspace root; CLI `--workspace`, else `INFINIA_WORKSPACE`, else unbound. */
  workspace?: string
  /** Directory hosted as the static web bundle (`infinia --web`); omitted = API only. */
  webDir?: string
  /** Desktop update bridge (S-14 R27); absent degrades to idle (R28). */
  updateBridge?: UpdateBridge
  /** Environment source; `process.env` by default (tests inject their own). */
  env?: NodeJS.ProcessEnv
  /**
   * The built-in official cloud defaults; `compose/cloud-defaults.ts` by
   * default. Tests pass an empty table to model a cloud nobody configured.
   */
  cloudDefaults?: StoreConfig
}

export interface ComposedApp {
  app: FastifyInstance
  port: number
  host: string
  /** True when `host` reaches beyond loopback (a confirmed `--allow-remote` bind). */
  remote: boolean
  dataDir: string
  token: string
  /** Workspace root handed to tools and the broker; `null` when unbound. */
  workspace: string | null
  /** Live event fan-out; SSE routes subscribe through the app. */
  bus: InMemoryEventBus
  /** The session-log store; `close()` releases the SQLite handle. The
   * composition root wraps the SQLite adapter with the atomic-counter store
   * (specs/workflow R31〔2026-12-29 补 · 安全审查〕), so the contract is the
   * port plus the handle release. */
  store: StorePort & { close(): void }
  /** The agent session orchestrator (create/start/steer/approve/…). */
  sessions: SessionService
  /** The project service (specs/projects, card P1) behind the /projects routes. */
  projects: ProjectService
  /** Provider configuration service backing the S-15 提供商 routes. */
  providers: ProviderService
  /** First-boot provider seed from the environment (never rejects). */
  providerSeed: Promise<ProviderSeedOutcome>
  /** Boot recovery of every persisted session (`StorePort.listSessions`). */
  recovery: Promise<SessionState[]>
  /** 数据设置接线卡 (specs/settings R41): the boot retention application. */
  retention: Promise<void>
  /** Binds the CLI workspace into the workspace service; `null` when unbound. */
  workspaceBind: Promise<Workspace | null> | null
  /**
   * specs/projects R8a (card P2): resolves once the boot chain has ensured a
   * project for the effective host-level binding (skip on an invalid or
   * unreadable directory). Never rejects.
   */
  hostProjectEnsure: Promise<void>
  /**
   * The write-tool snapshot store (S-15 R32, card 快照接线) under
   * `<dataDir>/snapshots`; backs the change list, the diff and the revert.
   */
  snapshots: SnapshotStore
  /**
   * The R35 append → publish pipeline for service-produced frames (card 快照
   * 接线): log append, fold into the live state, bus publication.
   */
  appendSessionEvent: (record: SessionEventInput) => Promise<Event>
  /** The skill registry service (宿主接线卡 item 1). */
  skills: SkillService
  /** The memory entry service (宿主接线卡 item 1). */
  memory: MemoryService
  /** The MCP server directory service (宿主接线卡 item 1). */
  mcp: McpServerService
  /**
   * The shared tool registry (宿主接线卡 item 1): builtin tools plus the MCP
   * projections; tests use it to drive projected tools directly.
   */
  registry: ToolRegistry
  /** Boot rescan of the skill sources (S-08 R1); resolves when fresh. */
  skillsScan: Promise<void>
  /** Boot restore of every persisted MCP server (S-07 R8); never rejects. */
  mcpRestore: Promise<void>
  /** The workflow engine service (R2.8c): runs, templates, approvals. */
  workflows: WorkflowService
  /** Boot recovery of interrupted runs (E17): they become failed/INTERRUPTED. */
  workflowsRecover: Promise<string[]>
  /** The schedule service (R2.9, S-11) behind the /schedules routes. */
  schedules: ScheduleService
  /** The R2.11b wiring (S-14): logger, GET /logs service, /updates service. */
  logsUpdates: LogsUpdatesWired
  /** The token-usage aggregator behind `GET /api/v1/usage` (收尾卡 item 1). */
  usage: UsageService
  /** 〔2026-12-26 补〕S-15 R52: the usage reads' current-price source (compose/usage-pricing.ts). */
  usagePricing: UsagePricingSource
  /** The plugin-package installer over the composed MCP directory (R10.19). */
  installer: PackageInstaller
  /** R12 startup cleanup of leftover install directories; never rejects. */
  packagesCleanup: Promise<void>
  /** Installed-package skill roots, `packageId` ascending (specs/packages R16). */
  packageSkillRoots(): Promise<string[]>
  /** The store install flow behind the /store routes (specs/store, R10.19). */
  pluginStore: PluginStoreService
  /** The signed-catalog fetcher behind the /store catalog reads. */
  catalog: CatalogFetcher
  /** The shared account+store configuration source (specs/store R1). */
  storeConfig: StoreConfigSource
  /** The local cloud-account service behind the /account routes (S-24). */
  accountService: AccountService
  /** Boot restore of the saved sign-in (S-24 R16); never rejects. */
  accountInit: Promise<AccountState>
  /** Releases the SQLite connection (tests and graceful shutdown). */
  close(): void
}

