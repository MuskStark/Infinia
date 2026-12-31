import { z } from 'zod'

import {
  AppearanceSettingsSchema,
  ChatSettingsSchema,
  DEFAULT_MEMORY_SETTINGS,
  DEFAULT_PROJECT_SETTINGS,
  JsonValueSchema,
  MemorySettingsSchema,
  ProjectSettingsSchema,
  BudgetSettingsSchema,
  DEFAULT_BUDGET_SETTINGS,
  ContextSettingsSchema,
  DEFAULT_CONTEXT_SETTINGS,
  UpdateSettingsBodySchema,
  type AppearanceSettings,
  type BudgetSettings,
  type ChatSettings,
  type ContextSettings,
  type MemorySettings,
  type ProjectSettings,
  type SettingsDocument,
  type StorePort,
  type SystemSettings,
  type Clock,
} from '@infinia/v2-protocol'

/**
 * Settings document (spec S-14 rules R1–R7; HTTP contract S-15 R25/R6). The
 * persisted groups (`appearance`/`chat`/`client`) live under one `StorePort`
 * key; `system` is never persisted — the composition root supplies dataDir
 * and version at construction. No I/O here: everything goes through the
 * injected store.
 */

/** Single key holding the persisted groups of the settings document. */
export const SETTINGS_STORE_KEY = 'settings/document'

/** Default `appearance.fontSize` for a fresh data directory (S-14 R2). */
export const DEFAULT_FONT_SIZE = 14

/** Error codes raised by the settings domain (S-15 error table). */
export type SettingsErrorCode = 'INVALID_BODY' | 'INVALID_KEY'

/** Error with a stable machine-readable `code` and offending `path`. */
export class SettingsError extends Error {
  readonly code: SettingsErrorCode
  /** Field path relative to the document root, e.g. `appearance.theme`. */
  readonly path: string | undefined

  constructor(code: SettingsErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'SettingsError'
    this.code = code
    this.path = path
  }
}

/** Groups persisted under {@link SETTINGS_STORE_KEY} (`system` is runtime). */
export interface PersistedSettings {
  appearance: AppearanceSettings
  chat: ChatSettings
  client: Record<string, JsonValue>
  /** R32〔2026-12-04 补, card C29〕: memory-extraction policy group. */
  memory: MemorySettings
  /** specs/projects R9 (card P1): the "most recently used" project pointer. */
  projects: ProjectSettings
  /** specs/workflow R20〔2026-12-13 补〕: the budget limits. */
  budget: BudgetSettings
  /** specs/settings R35〔2026-12-13 补〕: the context-management thresholds. */
  context: ContextSettings
}


/**
 * Persisted shape: protocol groups plus a JSON-only `client` record. The
 * `memory` group defaults so a pre-C29 stored document still parses (R32:
 * absence reads as the defaults, no migration). The `projects` group defaults
 * the same way for pre-P1 documents (specs/projects R9: absence reads as no
 * last project).
 */
const BasePersistedSettingsSchema = z.strictObject({
  appearance: AppearanceSettingsSchema,
  chat: ChatSettingsSchema,
  client: z.record(z.string(), JsonValueSchema),
  memory: MemorySettingsSchema.default(DEFAULT_MEMORY_SETTINGS),
  projects: ProjectSettingsSchema.default(DEFAULT_PROJECT_SETTINGS),
  budget: BudgetSettingsSchema.default(DEFAULT_BUDGET_SETTINGS),
  context: ContextSettingsSchema.default(DEFAULT_CONTEXT_SETTINGS),
})
/**
 * specs/settings R36: the stored document also carries feature-owned groups
 * under any other top-level key. They are passed through untouched here —
 * a PATCH replaces a group whole; the feature that owns it validates it.
 * 〔2026-12-29 补 · 安全审查〕exported for the KV import gate (RULES R53):
 * an imported `settings/document` must parse with the same schema a read of
 * the store parses with.
 */
export const StoredDocumentSchema = BasePersistedSettingsSchema.catchall(z.unknown())

type JsonValue = z.output<typeof JsonValueSchema>
export type PersistedExtensions = Record<string, Record<string, JsonValue>>

/** The feature-owned groups of a stored document. */
function extensionsOf(stored: Record<string, unknown>): PersistedExtensions {
  const extensions: PersistedExtensions = {}
  for (const [key, value] of Object.entries(stored)) {
    if (key in defaultPersisted() || key === 'system') continue
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      extensions[key] = value as Record<string, JsonValue>
    }
  }
  return extensions
}

/** The feature-owned groups of a PATCH body (each must be a JSON object). */
function patchedExtensions(body: Record<string, unknown>): PersistedExtensions {
  const extensions: PersistedExtensions = {}
  for (const [key, value] of Object.entries(body)) {
    if (key in defaultPersisted()) continue
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new SettingsError('INVALID_BODY', `'${key}' must be a settings group (a JSON object)`, key)
    }
    extensions[key] = JsonValueSchema.parse(value) as Record<string, JsonValue>
  }
  return extensions
}



/** Fresh-data-directory document (S-14 R2); returned and written back by R1. */
export function defaultPersisted(): PersistedSettings {
  return {
    appearance: { theme: 'system', language: 'zh', fontSize: DEFAULT_FONT_SIZE },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    client: {},
    memory: { ...DEFAULT_MEMORY_SETTINGS },
    projects: { ...DEFAULT_PROJECT_SETTINGS },
    budget: { ...DEFAULT_BUDGET_SETTINGS },
    context: { ...DEFAULT_CONTEXT_SETTINGS },
  }
}

export interface SettingsServiceOptions {
  store: StorePort
  /** Reserved for future document timestamps; unused by this version. */
  clock?: Clock
  /** Runtime `system` group (dataDir, version) supplied by the caller (R7). */
  system: SystemSettings
}

/** Field path of the first zod issue, dotted; empty for body-level errors. */
function firstPath(error: z.ZodError): string | undefined {
  const first = error.issues[0]
  if (first === undefined) return undefined
  const parts = first.path.map((segment) => String(segment))
  return parts.length === 0 ? undefined : parts.join('.')
}

/** Deep-merge on one field (R3): a patch value replaces even `null`. */
function applied<T>(patched: T | undefined, current: T): T {
  return patched === undefined ? current : patched
}

export class SettingsService {
  private readonly store: StorePort
  private readonly system: SystemSettings

  constructor(options: SettingsServiceOptions) {
    this.store = options.store
    this.system = { dataDir: options.system.dataDir, version: options.system.version }
  }

  /** Runtime `system` group exactly as supplied at construction (R7). */
  systemInfo(): SystemSettings {
    return { ...this.system }
  }

  /**
   * Complete four-group document (R1): a missing or unreadable persisted key
   * behaves like a fresh data directory — defaults are returned and written
   * back, so later reads see an ordinary document.
   */
  async get(): Promise<SettingsDocument> {
    const stored = await this.readStored()
    const persisted = this.namedOf(stored)
    return { ...persisted, ...extensionsOf(stored), system: this.systemInfo() }
  }

  /**
   * Partial update (R3–R6): validates the raw body, deep-merges
   * `appearance`/`chat`, replaces `client` wholesale, writes the persisted
   * groups back and returns the new document (specs/settings R36: any other
   * top-level key is a feature-owned group, replaced whole). The read-only
   * `system` group raises `INVALID_KEY`; type mismatches — including a group
   * that is not a JSON object — raise `INVALID_BODY`; neither modifies the
   * document.
   */
  async patch(body: unknown): Promise<SettingsDocument> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new SettingsError('INVALID_BODY', 'settings patch body must be a JSON object')
    }
    for (const key of Object.keys(body)) {
      // The read-only group is refused by name; any other unknown key is a
      // feature-owned group (R36) and is checked by `patchedExtensions`.
      if (key === 'system') {
        throw new SettingsError('INVALID_KEY', `'system' is not a patchable settings group`, 'system')
      }
    }
    const parsed = UpdateSettingsBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new SettingsError('INVALID_BODY', 'settings patch has an invalid field', firstPath(parsed.error))
    }
    const body_ = parsed.data
    let clientJson: Record<string, JsonValue> | undefined
    if (body_.client !== undefined) {
      clientJson = {}
      for (const [key, value] of Object.entries(body_.client)) {
        const checked = JsonValueSchema.safeParse(value)
        if (!checked.success) {
          throw new SettingsError('INVALID_BODY', `'client.${key}' must be a JSON value`, `client.${key}`)
        }
        clientJson[key] = checked.data
      }
    }
    const stored = await this.readStored()
    const current = this.namedOf(stored)
    const next: PersistedSettings = {
      appearance: {
        theme: applied(body_.appearance?.theme, current.appearance.theme),
        language: applied(body_.appearance?.language, current.appearance.language),
        fontSize: applied(body_.appearance?.fontSize, current.appearance.fontSize),
      },
      chat: {
        defaultModelId: applied(body_.chat?.defaultModelId, current.chat.defaultModelId),
        defaultSandbox: applied(body_.chat?.defaultSandbox, current.chat.defaultSandbox),
      },
      client: clientJson ?? current.client,
      // R32〔2026-12-04 补, card C29〕: deep-merge like the other typed groups.
      memory: {
        autoExtract: applied(body_.memory?.autoExtract, current.memory.autoExtract),
        autoExtractScope: applied(body_.memory?.autoExtractScope, current.memory.autoExtractScope),
      },
      // specs/projects R9 (card P1): deep-merge like the other typed groups.
      projects: {
        lastProjectId: applied(body_.projects?.lastProjectId, current.projects.lastProjectId),
      },
      // specs/workflow R20: deep-merge like the other typed groups.
      budget: {
        windowMs: applied(body_.budget?.windowMs, current.budget.windowMs),
        maxTokens: applied(body_.budget?.maxTokens, current.budget.maxTokens),
        maxRequests: applied(body_.budget?.maxRequests, current.budget.maxRequests),
      },
      // specs/settings R35: deep-merge like the other typed groups.
      context: {
        maxMessages: applied(body_.context?.maxMessages, current.context.maxMessages),
        enabled: applied(body_.context?.enabled, current.context.enabled),
        truncateThreshold: applied(body_.context?.truncateThreshold, current.context.truncateThreshold),
        compressEnabled: applied(body_.context?.compressEnabled, current.context.compressEnabled),
        compressThreshold: applied(body_.context?.compressThreshold, current.context.compressThreshold),
        compressModel: applied(body_.context?.compressModel, current.context.compressModel),
      },
    }
    // R36: stored feature-owned groups, with the patched ones replacing theirs.
    const extensions = { ...extensionsOf(stored), ...patchedExtensions(body as Record<string, unknown>) }
    await this.store.set(SETTINGS_STORE_KEY, JsonValueSchema.parse({ ...next, ...extensions }))
    return { ...next, ...extensions, system: this.systemInfo() }
  }

  /** Reads (or seeds) the persisted groups; never returns a partial document. */
  private async readStored(): Promise<Record<string, unknown>> {
    const raw = await this.store.get(SETTINGS_STORE_KEY)
    if (raw !== null) {
      const parsed = StoredDocumentSchema.safeParse(raw)
      if (parsed.success) return parsed.data
    }
    const defaults = defaultPersisted()
    await this.store.set(SETTINGS_STORE_KEY, JsonValueSchema.parse(defaults))
    return { ...defaults }
  }

  /** The named groups of a stored document (already validated as a whole). */
  private namedOf(stored: Record<string, unknown>): PersistedSettings {
    // The stored schema already accepted the whole document; the strict base
    // sees only the named keys, without the feature-owned groups.
    const named = Object.fromEntries(Object.keys(defaultPersisted()).map((key) => [key, stored[key]]))
    return BasePersistedSettingsSchema.parse(named)
  }
}
