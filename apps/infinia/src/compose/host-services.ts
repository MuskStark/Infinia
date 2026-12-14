import { join } from 'node:path'

import { createFsSnapshotStore, createNodeArtifactPort, createNodeFsPort } from '@infinia/v2-adapters'
import { NotificationService, ProviderService, SettingsService, WorkspaceService } from '@infinia/v2-agent'
import type { HooksRuntime } from '@infinia/v2-agent'
import { DEFAULT_CONTEXT_SETTINGS } from '@infinia/v2-protocol'
import type { ArtifactPort, Clock, ContextSettings, Logger, SandboxLevel, SnapshotStore, StorePort } from '@infinia/v2-protocol'

import { createHostChatFactory } from './chat.js'
import { createExtensionSettingsRefs, readExtensionSettings } from './extension-settings.js'
import type { ExtensionSettingsRefs } from './extension-settings.js'
import { loadHooksRuntime } from './hooks.js'
import { hostFetchWithTrace } from './upstream-trace.js'

/**
 * The host-services block of the composition root: the provider service with
 * its traced chat factory, the settings service plus the two sync default
 * holders (R11 model, S-14 sandbox), notifications, the snapshot store, the
 * workspace service, the artifact port and the hook runtime.
 * Behaviour-preserving move out of `compose.ts` (same construction order).
 */

export interface HostServicesWiring {
  store: StorePort
  clock: Clock
  logger: Logger
  dataDir: string
  version: string
  /** `$INFINIA_TRACE_DIR` — request/response trace directory; absent = off. */
  traceDir: string | undefined
}

export interface WiredHostServices {
  providers: ProviderService
  settings: SettingsService
  /** Sync settings holder of `chat.defaultModelId` (S-15 R11). */
  defaultModelRef: { current: string | null }
  /** Sync settings holder of `chat.defaultSandbox` (S-14). */
  defaultSandboxRef: { current: SandboxLevel | null }
  /** Sync settings holder of `context` (specs/settings R35, card 上下文设置接线). */
  contextSettingsRef: { current: ContextSettings }
  /** specs/settings R37–R40 (card 灰色设置): the four feature-owned holders. */
  extensionRefs: ExtensionSettingsRefs
  notifications: NotificationService
  snapshots: SnapshotStore
  workspaceService: WorkspaceService
  artifacts: ArtifactPort
  hooks: HooksRuntime | undefined
}

export function wireHostServices(wiring: HostServicesWiring): WiredHostServices {
  // specs/settings R37–R40 (card 灰色设置): the ext.* holders — desktop shell
  // values, the retry card, the agent card and the notification policy. Built
  // first: the chat factory below reads the retry holder per created port.
  const extensionRefs = createExtensionSettingsRefs()
  const providers = new ProviderService({
    store: wiring.store,
    clock: wiring.clock,
    chatFactory: createHostChatFactory(
      hostFetchWithTrace((url, init) => fetch(url, { ...init }), wiring.traceDir),
      // specs/settings R38: read per created port (one per stream).
      extensionRefs.retry,
    ),
  })
  const settings = new SettingsService({ store: wiring.store, clock: wiring.clock, system: { dataDir: wiring.dataDir, version: wiring.version } })
  // The R11 precheck must throw synchronously (S-01 R1/R3), so the settings
  // default model reaches the session service through this holder: loaded
  // once at boot, refreshed on every settings patch (incl. the first-boot
  // seed). The per-stream provider resolution reads the store fresh anyway.
  const defaultModelRef: { current: string | null } = { current: null }
  // Same pattern for the default sandbox (`chat.defaultSandbox`, S-14): the
  // session stack decides and prunes with it, and the Session resource renders
  // it — one holder kept fresh here and by every settings patch.
  const defaultSandboxRef: { current: SandboxLevel | null } = { current: null }
  // specs/settings R35 (card 上下文设置接线): the context-management group the
  // session stack turns into the core compaction policy — same holder pattern.
  const contextSettingsRef: { current: ContextSettings } = { current: DEFAULT_CONTEXT_SETTINGS }
  void settings
    .get()
    .then((document) => {
      if (defaultModelRef.current === null) defaultModelRef.current = document.chat.defaultModelId
      if (defaultSandboxRef.current === null) defaultSandboxRef.current = document.chat.defaultSandbox
      contextSettingsRef.current = document.context
      readExtensionSettings(document, extensionRefs)
    })
    .catch(() => undefined)
  const notifications = new NotificationService({ store: wiring.store, clock: wiring.clock })
  // Write-tool baselines (S-15 R32–R35, card 快照接线): byte copies plus the
  // per-session manifest under the data directory, shared by the workspace
  // service (diff/revert/change list) and the session stack's tool runner.
  const snapshots = createFsSnapshotStore(join(wiring.dataDir, 'snapshots'))
  const workspaceService = new WorkspaceService({ fs: createNodeFsPort(), store: wiring.store, clock: wiring.clock, snapshots })
  // Over-budget tool output persistence (SPEC.md R22, card 大结果落盘): the
  // tool runner saves full text under `<dataDir>/artifacts/`.
  const artifacts = createNodeArtifactPort(wiring.dataDir)
  // Hooks (specs/hooks/SPEC.md, card C16): loaded once at boot; a missing
  // hooks.json is the normal state, a broken file warns once and disables (R1).
  const hooks = loadHooksRuntime({ dataDir: wiring.dataDir, logger: wiring.logger })
  return { providers, settings, defaultModelRef, defaultSandboxRef, contextSettingsRef, extensionRefs, notifications, snapshots, workspaceService, artifacts, hooks }
}
