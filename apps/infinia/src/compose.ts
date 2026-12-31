/// <reference types="node" />

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { createComputerPort, createFileUploadStore, createSqliteStore } from '@infinia/v2-adapters'
import { UploadService } from '@infinia/v2-agent'
import type { ProjectService, SessionService, StoreAccountPort, TaskRegistrySource } from '@infinia/v2-agent'
import type { Workspace } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'

import { createComposedApp } from './compose/app.js'
import { createSuggestSeam, createTranslateSeam } from './compose/model-roles.js'
import { createUsagePricingSource } from './compose/usage-pricing.js'
import type { ComposedApp, ComposeOptions } from './compose/contracts.js'

export type { ComposedApp, ComposeOptions } from './compose/contracts.js'
import { bootDataDirLogger, resolveDataDir } from './compose/data-directory.js'
import { applyPendingRestore } from './compose/data-restore.js'
import { wireRouteStack } from './compose/route-stack.js'

import { composeAccount, storeAccountPortOf } from './compose/account.js'
import { resolveBindAddress } from './compose/bind.js'
import { readVersion } from './compose/app-info.js'
import { wireAgentStack } from './compose/agent-stack.js'
import { wireApprovalBridge } from './compose/approval-bridge.js'
import { wireAutomation } from './compose/automation.js'
import { workflowBudgetSources } from './compose/workflow-budget.js'
import { wireBoot } from './compose/boot.js'
import { desktopBridgeFromEnv } from './compose/desktop-update-proxy.js'
import { defaultDataDir, isDirectory, parseExtraOrigins, parsePortEnv, resolveWorkspace, webDirFromEnv } from './compose/env.js'
import { createExcelWorkspaceRootResolver } from './compose/excel-roots.js'
import { hostFilesystemDefaultDirectory } from './compose/filesystem-default.js'
import { wireHostServices } from './compose/host-services.js'
import { wireMcp } from './compose/mcp.js'
import { composePackages } from './compose/packages.js'
import { readProviderConfig, seedProviderFromEnv } from './compose/provider.js'
import { routeInternalErrorsTo } from './compose/server-bridge.js'
import { settingsFacet } from './compose/routes.js'
import { wireProjects } from './compose/projects.js'
import { wireSkillsMemoryRegistry } from './compose/skills.js'
import { composeStore } from './compose/store.js'
import { execEnvFrom } from './compose/tools.js'
import { wireUpdatesAndUsage } from './compose/updates.js'
import { createUploadReferenceProbe } from './compose/uploads-probe.js'
import { createSystemClock } from './ports/clock.js'

/**
 * Composition root (cards R2.1 + wiring): reads environment and CLI options,
 * builds the SQLite store under the data directory, wires the workspace,
 * upload, settings and notification services plus the agent session service
 * through the in-memory event bus, recovers persisted sessions at boot and
 * is the only place allowed to construct adapters (plan §2.1). Provider
 * configuration is seeded from the environment on first boot — see
 * `compose/provider.ts`. The cohesive wiring blocks live beside it under
 * `compose/` (updates/usage, skills/memory/registry, MCP, the session stack,
 * workflows/schedules), each taking explicit parameters.
 */

export const DEFAULT_PORT = 24058
export const DEFAULT_HOST = '127.0.0.1'

/** specs/computer S-26 R1: the platforms the upstream computer-use runtime ships for. */
export const COMPUTER_USE_PLATFORMS: ReadonlySet<NodeJS.Platform> = new Set<NodeJS.Platform>(['darwin', 'win32', 'linux'])

export function compose(options: ComposeOptions = {}): ComposedApp {
  const env = options.env ?? process.env
  // Fail closed: without a token every request would 401 anyway (plan §3.1,
  // S-15 R1); requiring it up front keeps the misconfiguration visible.
  const token = env.INFINIA_TOKEN
  if (token === undefined || token === '') {
    throw new Error(
      'INFINIA_TOKEN is not set: export a bearer token before starting the server.',
    )
  }

  const port = options.port ?? parsePortEnv(env.INFINIA_PORT, 'INFINIA_PORT') ?? DEFAULT_PORT
  // specs/cli R3 (〔2026-12-13 补 · 代码审查〕): a non-loopback bind is refused
  // without `--allow-remote`; a confirmed one hosts the web bundle without
  // the token (API-only behind the `Authorization` header).
  const { host, remote } = resolveBindAddress(options.host ?? DEFAULT_HOST, options.allowRemote === true)
  // specs/settings R42: a recorded data-directory move is applied before the
  // store opens; `baseDir` is where such a move is recorded.
  const baseDir = options.dataDir ?? defaultDataDir(env)
  mkdirSync(baseDir, { recursive: true })
  const dataDir = resolveDataDir(baseDir, bootDataDirLogger)
  const extraOrigins = parseExtraOrigins(env.INFINIA_CORS_EXTRA_ORIGINS)
  const workspace = resolveWorkspace(options.workspace, env)

  const webDir = options.webDir ?? webDirFromEnv(env)
  if (webDir !== undefined && !isDirectory(webDir)) {
    throw new Error(`Web bundle directory not found: ${webDir} (build packages/web first).`)
  }
  // Data directory + session store (plan §3.7): the SQLite adapter owns the
  // append-only session log the SSE replay reads from. Before it opens, a
  // pending staged restore replaces its files (specs/settings R41: a restore
  // never touches a live database — it lands at the next boot).
  mkdirSync(dataDir, { recursive: true })
  applyPendingRestore(dataDir)
  // The SQLite store's transactional `nextCounter` (specs/workflow R30-R31,
  // specs/runs R18〔2026-12-29 补 · 安全审查〕): the run index, the schedule
  // audit seq and the webhook ledger counters all need the read-modify-write
  // to be atomic.
  const store = createSqliteStore(join(dataDir, 'infinia.sqlite'))

  const bus = new InMemoryEventBus()
  // Fail-closed validation of an explicitly set seed configuration (compose/provider.ts).
  readProviderConfig(env)
  const clock = createSystemClock()
  const version = readVersion()
  // R2.11b (S-14) + 收尾卡: logger, /logs, /updates, update checks, usage —
  // one block, see `compose/updates.ts`.
  const bridge = options.updateBridge ?? desktopBridgeFromEnv(env)
  const { logger, listings, updates, updateChecks, usage, logSource } = wireUpdatesAndUsage({
    dataDir,
    clock,
    version,
    bridge,
    store,
  })
  // Provider/settings/notification/workspace/snapshot/artifact/hook services
  // + the two sync settings holders — see `compose/host-services.ts`.
  const { providers, settings, defaultModelRef, defaultSandboxRef, contextSettingsRef, extensionRefs, notifications, snapshots, workspaceService, artifacts, hooks } =
    wireHostServices({ store, clock, logger, dataDir, version, traceDir: env.INFINIA_TRACE_DIR })
  routeInternalErrorsTo(logger)
  // Card C33〔2026-12-04 补〕: the background-task registry source the tools
  // read through. It is a lazy closure — the session service (which owns the
  // per-session registries) is built two blocks below, and the source is only
  // CALLED from tool executions long after boot.
  const sessionsRef: { current: SessionService | null } = { current: null }
  const taskRegistries: TaskRegistrySource = {
    registryFor: (sessionId) => sessionsRef.current?.taskHub?.registryFor(sessionId),
  }
  // specs/computer S-26 (card C3): the computer-use port over the upstream
  // runtime, started lazily on the model's first `computer` call and closed
  // with the rest of the stack below.
  const computer = COMPUTER_USE_PLATFORMS.has(process.platform) ? createComputerPort({ logger }) : undefined
  // Skills + memory + the shared tool registry (宿主接线卡, S-08/S-09): see `compose/skills.ts`.
  const { skills, skillTransfer, memory, registry, refreshSkills, markSkillsScanned } = wireSkillsMemoryRegistry({
    store,
    clock,
    logger,
    dataDir,
    workspaceRoot: workspace,
    execEnv: execEnvFrom(env),
    memoryWorkspaceRoot: async () => (await workspaceService.get()).rootPath,
    tasks: taskRegistries, searchOrigin: `http://127.0.0.1:${port}`, // specs/settings R34
    // specs/computer S-26 R1: the computer-use port exists only where the
    // upstream runtime has a package (macOS 14+, Windows, Linux).
    ...(computer === undefined ? {} : { computer }),
  })
  // specs/projects R4 (card P2): the late-bound project holder feeds the
  // per-session root resolvers; the service is built a few blocks below and
  // read only once sessions/prompt/mention (and excel tool calls) run, long
  // after boot. Declared before `wireMcp` so the excel resolver can share it.
  const projectsRef: { current: ProjectService | null } = { current: null }
  // Card R7.2 (specs/mcp R32a): the excel workspace resolver (`compose/excel-roots.ts`).
  const resolveExcelWorkspaceRoot = createExcelWorkspaceRootResolver({ projectsRef, workspaceService, hostRoot: workspace })
  // MCP (宿主接线卡, S-07; callback glue card MCP 收尾): see `compose/mcp.ts`.
  // The frame sink is `wireBoot`'s writer below (the closure only runs once
  // boot wiring exists).
  const { mcpClient, mcp, mcpCallbacks } = wireMcp({
    store,
    clock,
    registry,
    version,
    logger,
    resolveChat: (sessionModel) => providers.resolveChat(sessionModel),
    bus,
    publishFrame: async (event) => {
      await appendSessionEvent(event)
    },
    // Card R7.2 (S-07 R32a/R28): the built-in `excel` server is always
    // declared and resolves each call's workspace per session, and the
    // App-forwarded calls (R28) read the session permission facts through
    // the same late-bound holder as the task registries. 〔2026-12-11 修订 ·
    // 卡 R8.5〕the no-session App call (`sessionId: null`) decides with the
    // session service's default facts.
    resolveWorkspaceRoot: resolveExcelWorkspaceRoot,
    sessionPermission: (sessionId) => sessionsRef.current?.sessionPermission(sessionId) ?? null,
    defaultPermission: () => sessionsRef.current?.defaultPermission() ?? null,
    // Card R9.8 (S-07 R36): a filesystem server that names no directory
    // launches with the host's default one — `<repo>/.infinia` when the host
    // runs from a source checkout, `~/.infinia/infiniaProject` once packaged.
    filesystemDefaultDirectory: hostFilesystemDefaultDirectory(logger),
    // Card R10.19 (specs/packages R10): package servers run their script
    // entries through this host's Node.
    nodeExecutable: () => process.execPath,
    // specs/mail (S-28): the mail builtin keeps its credential key file
    // under `<dataDir>/mail/`.
    dataDir,
  })
  // The session stack: prompt/recovery/loader providers, log service, session
  // orchestrator, memory-extraction scheduler — see `compose/agent-stack.ts`.
  const { logs, sessions } = wireAgentStack({
    store,
    bus,
    workspaceRoot: workspace,
    projectsRef,
    dataDir,
    uploadsDir: join(dataDir, 'uploads'),
    snapshots,
    artifacts,
    hooks,
    logger,
    registry,
    execEnv: execEnvFrom(env),
    skills, refreshSkills,
    memory, settings, workspaceService, providers,
    defaultModelRef, defaultSandboxRef, contextSettingsRef,
    // specs/settings R37–R40 (card 灰色设置): clock + notifications for the
    // daily usage reminder, the ext.* holders for retry/language/policy.
    clock, notifications, extensionRefs, tasks: taskRegistries,
    onSessionRuntime: mcpCallbacks.onSessionRuntime,
    // R20 宿主接线: the message entries' budget gate — the holder is assigned
    // once `wireAutomation` builds the shared check below; the server listens
    // only after boot, so nothing calls the entries before that.
    checkBudget: () => sessionBudgetRef.current?.() ?? true,
  })
  // Card C33: from here on the tool source resolves the live task registries.
  sessionsRef.current = sessions
  const sessionBudgetRef: { current: (() => boolean | Promise<boolean>) | null } = { current: null }
  // specs/projects (card P1): the project service + the R9 settings pointer —
  // see `compose/projects.ts`. Built after the session stack (the seam reads
  // the recovered states; requests arrive long after boot).
  const { projects } = wireProjects({
    store,
    clock,
    sessions,
    settings,
    workspaceService,
  })
  // specs/projects R4 (card P2): the stack resolves each session's root hereon.
  projectsRef.current = projects

  const uploads = new UploadService({
    uploads: createFileUploadStore(dataDir),
    store,
    clock,
    isReferenced: createUploadReferenceProbe(logs, store),
  })
  const providerSeed = seedProviderFromEnv({
    store,
    env,
    providers,
    settings: settingsFacet(settings, defaultModelRef, defaultSandboxRef),
  })
  // Approval-wait bridge (S-14 R14): over-threshold approvals warn on the bus
  // (session and workflow-run approvals alike); R40 gates it by the centre
  // policy (card 灰色设置).
  wireApprovalBridge({ bus, clock, notifications, notificationsRef: extensionRefs.notifications })
  // The budget sources behind the run gate AND the message entries' gate (R20);
  // workflows + schedules with the run-frame handoff — see `compose/automation.ts`.
  // 〔2026-12-26 补〕S-15 R52: the usage reads are costed with the providers'
  // current prices (compose/usage-pricing.ts).
  const usagePricing = createUsagePricingSource(providers, () => defaultModelRef.current)
  const budgetSources = workflowBudgetSources({ settings, usage, clock })
  const automation = wireAutomation({
    store,
    clock,
    registry,
    workspaceRoot: workspace,
    logger,
    bus,
    defaultSandboxRef,
    notifications,
    notificationsRef: extensionRefs.notifications,
    budget: budgetSources,
    settings,
    providers,
  })
  // The message entries consult the very same check (R20 同一策略、同一用量来源).
  sessionBudgetRef.current = automation.workflows.budgetCheck
  // Card R10.19: installer + store front + cloud account; the installed
  // package skill roots are applied by `serve` (R16). The store's paid
  // installs read the account through a holder filled below (specs/account
  // R22, specs/store R27 〔2026-12-13 补 · 付费预留〕).
  const wiredPackages = composePackages({ store, clock, logger, dataDir, mcp, bus })
  const accountPort: { current: StoreAccountPort | undefined } = { current: undefined }
  const { catalog, pluginStore, config: storeConfig } = composeStore({
    store,
    clock,
    logger,
    env,
    installer: wiredPackages.installer,
    account: accountPort,
    ...(options.cloudDefaults === undefined ? {} : { defaults: options.cloudDefaults }),
  })
  const { account: accountService, init: accountInit } = composeAccount({ dataDir, clock, logger, bus, source: storeConfig })
  accountPort.current = storeAccountPortOf(accountService)
  // Boot chain (收尾卡 split): recovery, workspace binding, skill scan, MCP
  // restore, run recovery, the R8a ensure, the R35 frame writer and the
  // session-delete cascade — see `compose/boot.ts`.
  const { recovery, workspaceBind, skillsScan, mcpRestore, workflowsRecover, hostProjectEnsure, appendSessionEvent, onSessionDeleted } =
    wireBoot({
      store,
      logs,
      sessions,
      bus,
      workspaceService,
      workspace,
      skills,
      refreshSkills,
      mcp,
      workflows: automation.workflows,
      memory,
      snapshots,
      projects,
      logger,
    })

  // 数据设置接线卡 (specs/settings R41) + the remaining route seams —
  // see `compose/route-stack.ts`.
  const { data: dataRouteDeps, retention, routeDeps } = wireRouteStack({
    data: {
      store,
      clock,
      dataDir,
      settings,
      sessions,
      logPruner: logSource,
      logger,
      baseDir,
    },
    routes: {
      skillTransfer,
      // specs/settings R43: 翻译模型 → 快速模型 → 默认模型.
      translate: createTranslateSeam(providers, extensionRefs.models),
      // specs/http R47 (card W-A): 快速模型 → 默认模型 only.
      suggest: createSuggestSeam(providers, extensionRefs.models),
      clock,
      logs,
      sessions,
      projects,
      providers,
      workspace: workspaceService,
      uploads,
      notifications,
      settings,
      defaultModelRef,
      defaultSandboxRef,
      contextSettingsRef,
      extensionRefs,
      appendSessionEvent,
      mcp,
      skills,
      memory,
      markSkillsScanned,
      onSessionDeleted,
    },
    automation,
  })

  const app = createComposedApp({
    token,
    version,
    // 〔2026-12-30 补 · 安全审查，specs/http RULES R54〕the desktop supervisor
    // injects a per-launch nonce; with it set, the exempt health answer
    // carries the launch proof that anchors readiness to this child
    // (specs/desktop R2). Plain `serve` leaves it unset — shape unchanged.
    ...(env.INFINIA_LAUNCH_NONCE === undefined || env.INFINIA_LAUNCH_NONCE === ''
      ? {}
      : { launchNonce: env.INFINIA_LAUNCH_NONCE }),
    extraOrigins,
    local: !remote,
    webDir,
    logs,
    bus,
    routeDeps,
    data: dataRouteDeps,
    automation,
    listings,
    updates,
    usage,
    usagePricing,
    accountService,
    catalog,
    pluginStore,
    storeConfig,
  })

  return {
    app,
    port,
    host,
    remote,
    dataDir,
    token,
    workspace,
    bus,
    store,
    providers,
    providerSeed,
    recovery,
    retention,
    workspaceBind,
    hostProjectEnsure,
    sessions,
    projects,
    snapshots,
    appendSessionEvent,
    skills,
    memory,
    mcp,
    registry,
    skillsScan,
    mcpRestore,
    workflows: automation.workflows.service,
    workflowsRecover,
    schedules: automation.schedules,
    logsUpdates: { logger, listings, updates, logSource },
    usage,
    usagePricing,
    installer: wiredPackages.installer,
    packagesCleanup: wiredPackages.cleanup,
    packageSkillRoots: wiredPackages.skillRoots,
    pluginStore,
    catalog,
    storeConfig,
    accountService,
    accountInit,
    close: () => {
      // Card R10.19 order: the account first (closes a pending sign-in's
      // loopback listener), then the rest of the stack.
      void accountService.dispose().catch(() => undefined)
      automation.stop()
      updateChecks?.stop()
      void mcpClient.dispose().catch(() => undefined)
      void computer?.close().catch(() => undefined)
      store.close()
    },
  }
}
