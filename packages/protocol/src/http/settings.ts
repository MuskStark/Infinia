import { z } from 'zod'

import { JsonValueSchema } from './workflow.js'
import { SandboxLevelSchema } from './session.js'

/**
 * Settings document (S-15 资源字段表「SettingsDocument」). PATCH deep-merges
 * `appearance`/`chat` and replaces `client` wholesale; `system` is read-only
 * and touching it is 400 INVALID_KEY (R25).
 */

export const ThemeValues = ['system', 'light', 'dark'] as const
export const ThemeSchema = z.enum(ThemeValues)
export type Theme = (typeof ThemeValues)[number]

export const LanguageValues = ['zh', 'en'] as const
export const LanguageSchema = z.enum(LanguageValues)
export type Language = (typeof LanguageValues)[number]

export const AppearanceSettingsSchema = z.strictObject({
  theme: ThemeSchema,
  language: LanguageSchema,
  fontSize: z.number(),
})
export type AppearanceSettings = z.infer<typeof AppearanceSettingsSchema>

export const ChatSettingsSchema = z.strictObject({
  /** `null` = no default model yet (R11 resolution order). */
  defaultModelId: z.string().nullable(),
  defaultSandbox: SandboxLevelSchema,
})
export type ChatSettings = z.infer<typeof ChatSettingsSchema>

/**
 * Memory-extraction settings group (specs/memory/SPEC.md R11, card C29; the
 * settings-side contract is specs/settings R32). `autoExtractScope` targets
 * the storage scope of extracted entries — `session` is not a legal target
 * (extraction never writes the session domain).
 */
export const MemoryExtractionScopes = ['project', 'global'] as const
export const MemoryExtractionScopeSchema = z.enum(MemoryExtractionScopes)
export type MemoryExtractionScope = (typeof MemoryExtractionScopes)[number]

export const MemorySettingsSchema = z.strictObject({
  autoExtract: z.boolean(),
  autoExtractScope: MemoryExtractionScopeSchema,
})
export type MemorySettings = z.infer<typeof MemorySettingsSchema>

/** Fresh-data-directory defaults (specs/settings R32): extraction ON, project scope. */
export const DEFAULT_MEMORY_SETTINGS: MemorySettings = { autoExtract: true, autoExtractScope: 'project' }

/**
 * specs/projects R9 (card P1): the "most recently used" project pointer.
 * Written when a session is created inside a project; read when
 * `POST /sessions` omits `projectId`. Defaulted so pre-projects documents
 * (stored or over the wire) still parse — absence reads as no last project.
 */
export const ProjectSettingsSchema = z.strictObject({
  lastProjectId: z.string().nullable(),
})
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = { lastProjectId: null }

/** Frontend-only state (e.g. tab bar, F1.2), replaced as a whole group. */
/**
 * Budget group (specs/workflow R20〔2026-12-13 补〕): limits over a rolling
 * window. `null` is unlimited; the defaults limit nothing.
 */
export const BudgetSettingsSchema = z.strictObject({
  /** Window length in ms; not a finite positive number reads as 24 hours. */
  windowMs: z.number(),
  /** Window sum of input + output tokens; `null` = unlimited. */
  maxTokens: z.number().nullable(),
  /** Window count of model requests; `null` = unlimited. */
  maxRequests: z.number().nullable(),
})
export type BudgetSettings = z.infer<typeof BudgetSettingsSchema>

export const DEFAULT_BUDGET_SETTINGS: BudgetSettings = {
  windowMs: 24 * 60 * 60 * 1000,
  maxTokens: null,
  maxRequests: null,
}

/**
 * Context-management group (specs/settings R35〔2026-12-13 补〕; the settings
 * face of specs/context R5b/R6/R6b/R12/R25–R27): the compaction thresholds the
 * general page's context card edits. `maxMessages: null` = unlimited (no
 * message-count window, default retention 4); `compressModel: null` = follow
 * the session's current model. Ranges are validated here (out of range → 400
 * INVALID_BODY); the composition root additionally clamps a stored
 * out-of-range value to the boundary (specs/context R25).
 */
export const ContextSettingsSchema = z.strictObject({
  /** Retention window in messages (specs/context R6b); `null` = unlimited. */
  maxMessages: z.number().int().min(1).nullable(),
  /** R5b master switch: off = nothing is managed and over-window requests fail. */
  enabled: z.boolean(),
  /** Tool-output budget (specs/context R12; applied as UTF-8 bytes). */
  truncateThreshold: z.number().int().min(2000),
  /** R5b auto-compaction switch: off = no summaries, microcompact only. */
  compressEnabled: z.boolean(),
  /** Compaction trigger percent of the budget (specs/context R5), [20,100]. */
  compressThreshold: z.number().int().min(20).max(100),
  /** Summary-request model id (specs/context R27); `null` = follow current. */
  compressModel: z.string().min(1).nullable(),
})
export type ContextSettings = z.infer<typeof ContextSettingsSchema>

/** Upstream Cherry defaults (preferenceSchemas + contextSettings bounds). */
export const DEFAULT_CONTEXT_SETTINGS: ContextSettings = {
  maxMessages: null,
  enabled: true,
  truncateThreshold: 50_000,
  compressEnabled: true,
  compressThreshold: 80,
  compressModel: null,
}

/** A feature-owned settings group: a JSON object, validated where it is used. */
export const ExtensionGroupSchema = z.record(z.string(), JsonValueSchema)

/**
 * Desktop-shell group `ext.desktop` (specs/settings R37〔2026-12-13 补〕;
 * enforcement lives in the Electron main process, specs/desktop R29): the
 * startup/tray/network/runtime controls the general page edits. The group is
 * feature-owned (a PATCH replaces it whole), so the reader merges missing or
 * mistyped fields over these defaults instead of failing.
 */
export const DesktopProxyModes = ['system', 'custom', 'none'] as const
export const DesktopProxyModeSchema = z.enum(DesktopProxyModes)
export type DesktopProxyMode = (typeof DesktopProxyModes)[number]

export const DesktopSettingsSchema = z.strictObject({
  /** Register the app as a login item (applies live, specs/desktop R29 ③). */
  launchOnBoot: z.boolean(),
  /** Tray icon present; precondition of the two tray-dependent behaviours. */
  trayEnabled: z.boolean(),
  /** Next launch starts hidden in the tray (specs/desktop R6). */
  launchToTray: z.boolean(),
  /** Close hides to tray instead of quitting (specs/desktop R6). */
  trayOnClose: z.boolean(),
  /** Session proxy mode; the backend leg picks it up on its next start. */
  proxyMode: DesktopProxyModeSchema,
  /** `host:port` used when `proxyMode:"custom"` ('' = unset). */
  proxyServer: z.string().max(200),
  /** Off = the search adapter route refuses loopback/LAN provider URLs. */
  allowPrivateNetwork: z.boolean(),
  /** Applied before app ready; takes effect after a restart. */
  disableHardwareAcceleration: z.boolean(),
  /** Renderer reports turn activity; main holds a power-save blocker. */
  preventSleepWhenBusy: z.boolean(),
  /** The 显示应用 global shortcut key character ('' = unbound). */
  showAppKey: z.string(),
  /** Off = the main process keeps the 显示应用 shortcut unregistered. */
  showAppEnabled: z.boolean(),
})
export type DesktopSettings = z.infer<typeof DesktopSettingsSchema>

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  launchOnBoot: false,
  trayEnabled: true,
  launchToTray: false,
  trayOnClose: true,
  proxyMode: 'system',
  proxyServer: '',
  allowPrivateNetwork: true,
  disableHardwareAcceleration: false,
  preventSleepWhenBusy: false,
  showAppKey: '',
  showAppEnabled: true,
}

/** Retry card group `ext.retry` (specs/settings R38〔2026-12-13 补〕). */
export const RetrySettingsSchema = z.strictObject({
  /** Off = exactly one attempt per request (S-06 R6 retrying disabled). */
  enabled: z.boolean(),
  /** Extra attempts after the first; [1,10]. */
  maxRetries: z.number().int().min(1).max(10),
  /** Off = a fixed 1 s pause between attempts. */
  exponentialBackoff: z.boolean(),
  /** Re-stream once from this model when the primary budget is exhausted. */
  fallbackModel: z.string().min(1).nullable(),
})
export type RetrySettings = z.infer<typeof RetrySettingsSchema>

export const DEFAULT_RETRY_SETTINGS: RetrySettings = {
  enabled: false,
  maxRetries: 3,
  exponentialBackoff: true,
  fallbackModel: null,
}

/** Agent-behaviour group `ext.agent` (specs/settings R39〔2026-12-13 补〕). */
export const AgentSettingsSchema = z.strictObject({
  /** `'follow'` = no directive; anything else is a reply-language name. */
  replyLanguage: z.string().min(1),
  /** Gates the 打开开发者工具 entry (specs/desktop R29 ⑦). */
  developerMode: z.boolean(),
})
export type AgentSettings = z.infer<typeof AgentSettingsSchema>

export const DEFAULT_AGENT_SETTINGS: AgentSettings = { replyLanguage: 'follow', developerMode: false }

/**
 * Notification-policy group `ext.notifications` (specs/settings
 * R40〔2026-12-13 补〕): the centre-recording, usage-alert and system-popup
 * policy the notifications page edits.
 */
export const NotificationPolicySchema = z.strictObject({
  /** Off = the automatic approval/run-failure producers record nothing. */
  centerSystem: z.boolean(),
  /** Off = no usage-threshold reminders are produced. */
  centerUsage: z.boolean(),
  /** Daily token budget; `null` = none. */
  dailyBudgetTokens: z.number().int().min(1).nullable(),
  /** Budget percentage that triggers the reminder, [1,100]. */
  dailyThreshold: z.number().int().min(1).max(100),
  /** Client chime when a turn completes. */
  completionSound: z.boolean(),
  /** Master switch of every system-popup path (client side). */
  popupsMaster: z.boolean(),
  popupTurnCompleted: z.boolean(),
  popupUsage: z.boolean(),
  popupUpdate: z.boolean(),
})
export type NotificationPolicy = z.infer<typeof NotificationPolicySchema>

export const DEFAULT_NOTIFICATION_POLICY: NotificationPolicy = {
  centerSystem: true,
  centerUsage: true,
  dailyBudgetTokens: null,
  dailyThreshold: 80,
  completionSound: false,
  popupsMaster: false,
  popupTurnCompleted: false,
  popupUsage: false,
  popupUpdate: false,
}

/**
 * Merges a feature-owned group's stored value over its defaults, field by
 * field (specs/settings R36/R37: the owner validates; a mistyped or missing
 * field reads as the default instead of failing). `null` is honoured where
 * the schema allows it.
 */
export function mergeExtensionSettings<S extends Record<string, unknown>>(
  schema: { safeParse(value: unknown): { success: true; data: S } | { success: false } },
  defaults: S,
  stored: unknown,
): S {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return { ...defaults }
  const merged = { ...defaults }
  for (const key of Object.keys(defaults)) {
    const candidate = { ...merged, [key]: (stored as Record<string, unknown>)[key] }
    const parsed = schema.safeParse(candidate)
    if (parsed.success) Object.assign(merged, parsed.data)
  }
  return merged
}

/**
 * specs/settings R41〔2026-12-13 补〕: the data-domain feature-owned group
 * `ext.data` — the settings face of the data page (lean backup, log
 * retention, archive auto-clean, the cloud backup targets and the Obsidian
 * vault). A PATCH replaces the group whole (R36); a read goes through
 * {@link parseDataSettings}. Secrets (WebDAV/坚果云 passwords) never appear
 * here: they are write-only store values behind the target secret routes
 * (RULES R23 policy).
 */
export const DataSettingsSchema = z.strictObject({
  /** Lean backup: skip the regenerable `logs/` and `snapshots/` trees. */
  leanBackup: z.boolean(),
  /** Log retention window in days; entries older are pruned (R41). */
  logRetentionDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  /** Archived sessions older than this are purged; `null` = keep forever. */
  archiveRetentionDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.null()]),
  /** WebDAV target (non-secret part); absent = unconfigured. */
  webdav: z
    .strictObject({ url: z.string().min(1), username: z.string(), directory: z.string().min(1) })
    .optional(),
  /** 坚果云 target — WebDAV at the fixed service address; absent = unconfigured. */
  nutstore: z.strictObject({ username: z.string(), directory: z.string().min(1) }).optional(),
  /** Obsidian vault root; exports land in `<directory>/Infinia/`. */
  obsidian: z.strictObject({ directory: z.string().min(1) }).optional(),
})
export type DataSettings = z.output<typeof DataSettingsSchema>

/**
 * Fresh defaults (specs/settings R41): nothing configured, keep forever. The
 * optional target keys carry explicit `undefined`s so the shared lenient
 * merge (which iterates the default keys) also restores configured targets.
 */
export const DEFAULT_DATA_SETTINGS: DataSettings = {
  leanBackup: false,
  logRetentionDays: 30,
  archiveRetentionDays: null,
  webdav: undefined,
  nutstore: undefined,
  obsidian: undefined,
}

/** The stored `ext.data` group as the data page and the host read it (R41). */
export function parseDataSettings(stored: unknown): DataSettings {
  const parsed = mergeExtensionSettings(DataSettingsSchema, DEFAULT_DATA_SETTINGS, stored)
  return {
    leanBackup: parsed.leanBackup,
    logRetentionDays: parsed.logRetentionDays,
    archiveRetentionDays: parsed.archiveRetentionDays,
    ...(parsed.webdav === undefined ? {} : { webdav: parsed.webdav }),
    ...(parsed.nutstore === undefined ? {} : { nutstore: parsed.nutstore }),
    ...(parsed.obsidian === undefined ? {} : { obsidian: parsed.obsidian }),
  }
}

/**
 * Model-role group `ext.models` (specs/settings R43〔2026-12-13 补〕): the
 * models auxiliary work uses. `quickModelId` serves the background requests
 * (memory extraction, compaction summaries without their own model, the
 * retry fallback without its own model, translation without its own model);
 * `translateModelId` serves the 翻译 action. `null` = the role has no model
 * of its own and the chain falls through.
 */
export const ModelRolesSchema = z.strictObject({
  quickModelId: z.string().min(1).nullable(),
  translateModelId: z.string().min(1).nullable(),
  /**
   * specs/settings R44〔2026-12-26 补〕: the model `task` child sessions use
   * when the parent session follows (`subagentModel: null`); `null` = the
   * child uses the parent session's own model (specs/subagents R16).
   */
  subagentModelId: z.string().min(1).nullable(),
  /**
   * specs/economy R10 (specs/settings R45): whether economy mode's
   * automatic model choice may pick local (loopback) models; default
   * `false`.
   */
  economyLocalModels: z.boolean(),
})
export type ModelRoles = z.infer<typeof ModelRolesSchema>

export const DEFAULT_MODEL_ROLES: ModelRoles = { quickModelId: null, translateModelId: null, subagentModelId: null, economyLocalModels: false }

/** The stored `ext.models` group as the composition root reads it. */
export function parseModelRoles(stored: unknown): ModelRoles {
  return mergeExtensionSettings(ModelRolesSchema, DEFAULT_MODEL_ROLES, stored)
}

export const ClientSettingsSchema = z.record(z.string(), z.unknown())
export type ClientSettings = z.output<typeof ClientSettingsSchema>

export const SystemSettingsSchema = z.strictObject({
  dataDir: z.string(),
  version: z.string(),
})
export type SystemSettings = z.infer<typeof SystemSettingsSchema>

const SettingsDocumentBaseSchema = z.strictObject({
  appearance: AppearanceSettingsSchema,
  chat: ChatSettingsSchema,
  client: ClientSettingsSchema,
  /**
   * Memory-extraction group (R32). Defaulted so a pre-C29 document (stored or
   * over the wire) still parses: absence reads as extraction ON / project.
   */
  memory: MemorySettingsSchema.default(DEFAULT_MEMORY_SETTINGS),
  /**
   * specs/projects R9 group (card P1). Defaulted the same way: a pre-projects
   * document parses with `lastProjectId: null`.
   */
  projects: ProjectSettingsSchema.default(DEFAULT_PROJECT_SETTINGS),
  /** Budget group (specs/workflow R20). Defaulted: absence reads as unlimited. */
  budget: BudgetSettingsSchema.default(DEFAULT_BUDGET_SETTINGS),
  /** Context group (specs/settings R35). Defaulted: absence reads as the defaults. */
  context: ContextSettingsSchema.default(DEFAULT_CONTEXT_SETTINGS),
  /** Read-only group. */
  system: SystemSettingsSchema,
})
  /**
   * Extension groups (specs/settings R36): any other top-level key is a
   * feature's own settings group, validated by that feature. A group must be
   * a JSON object; a PATCH replaces it whole (the caller sends the merged
   * group). Named groups above keep their deep-merge rules.
   */
export type SettingsDocument = z.output<typeof SettingsDocumentBaseSchema>

/**
 * Extension groups (specs/settings R36): any other top-level key is a
 * feature's own settings group, validated where it is used (read it with
 * {@link extensionGroup}). A PATCH replaces a group whole — the caller sends
 * the merged group. The named groups keep their types and deep-merge rules.
 */
export const SettingsDocumentSchema: z.ZodType<SettingsDocument> = SettingsDocumentBaseSchema.catchall(z.unknown())

/** A feature-owned group of a settings document; `undefined` when absent. */
export function extensionGroup(document: SettingsDocument, name: string): Record<string, unknown> | undefined {
  const value: unknown = (document as Record<string, unknown>)[name]
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

/** PATCH /settings body — partial groups; `client` replaces the whole group. */
const UpdateSettingsBodyBaseSchema = z.strictObject({
  appearance: AppearanceSettingsSchema.partial().optional(),
  chat: ChatSettingsSchema.partial().optional(),
  client: ClientSettingsSchema.optional(),
  memory: MemorySettingsSchema.partial().optional(),
  projects: ProjectSettingsSchema.partial().optional(),
  budget: BudgetSettingsSchema.partial().optional(),
  context: ContextSettingsSchema.partial().optional(),
})
export type UpdateSettingsBody = z.output<typeof UpdateSettingsBodyBaseSchema>

export const UpdateSettingsBodySchema: z.ZodType<UpdateSettingsBody> =
  UpdateSettingsBodyBaseSchema.catchall(ExtensionGroupSchema)
