/*
 * Frontend-only settings in the `client` group (card F4.8/F4.9): the fields
 * the SettingsDocument schema does not carry (launch behaviour, send key,
 * per-type notification toggles, shortcut overrides, pending data dir) live
 * under `SettingsDocument.client` — S-14 R4 replaces that group wholesale on
 * PATCH, so every save re-reads the document and merges the keys back into
 * the sibling values it just saw (same discipline as the tab bar's
 * persistence, F1.2). One flat key per preference; unknown or malformed
 * values read back as "unset" instead of corrupting the page.
 */
import type { Api } from '@infinia/v2-client'

import { SHORTCUT_BINDING_KEYS } from '../shortcuts/shortcutRegistry.js'

/** The `client`-group keys this project owns, all flat dotted strings. */
export const CLIENT_KEYS = {
  /** `'reopen'` = reopen the last open tabs at boot; `'home'` = new-session page. */
  launchBehavior: 'general.launchBehavior',
  /** Default workspace directory proposed for new sessions (desktop). */
  defaultWorkspaceDir: 'general.defaultWorkspaceDir',
  /** `'enter'` = Enter sends; `'modEnter'` = Ctrl/⌘+Enter sends. */
  sendKey: 'general.sendKey',
  /** Notification toggles per producer type (S-14 R13). */
  notifyApproval: 'notifications.approvalWaiting',
  notifyRunFailed: 'notifications.runFailed',
  /** Shortcut overrides: action id → key character (see shortcutRegistry). */
  shortcutBindings: 'shortcuts.bindings',
  /** Per-row enable states (specs/web R91 补): action id → boolean; absent = on. */
  shortcutEnabled: 'shortcuts.enabled',
  /** 数字快捷键 (specs/web R91 补): 'conversation' | 'off'. */
  shortcutNumberMode: 'shortcuts.numberMode',
  /** 本地备份 panel (specs/web R92 修订): the chosen backup directory. */
  backupDir: 'dataUsage.backupDir',
  /** 本地备份 panel: the archive written by the most recent local backup. */
  lastBackupFile: 'dataUsage.lastBackupFile',
  /** Web search provider (specs/settings R34): SearXNG base URL + toggle. */
  webSearch: 'webSearch',
  /**
   * Card W5 (specs/http 路由表补记): the public base URL the webhook trigger
   * addresses are built from; empty/absent = the inbound request's Origin.
   */
  webhookBaseUrl: 'webhookBaseUrl',
} as const

export type LaunchBehavior = 'reopen' | 'home'
export type SendKey = 'enter' | 'modEnter'

/** The parsed view of this project's `client` keys; missing = defaults. */
export interface ClientPreferences {
  launchBehavior: LaunchBehavior | null
  defaultWorkspaceDir: string | null
  sendKey: SendKey | null
  notifyApproval: boolean | null
  notifyRunFailed: boolean | null
  shortcutBindings: Record<string, string>
  shortcutEnabled: Record<string, boolean>
  shortcutNumberMode: 'conversation' | 'off' | null
  /** 本地备份 panel (specs/web R92 修订): the backup dir + last archive. */
  backupDir: string | null
  lastBackupFile: string | null
  /** specs/settings R34: the configured web-search provider; `null` = none. */
  webSearch: WebSearchSettings | null
  /** Card W5: the webhook public base URL; `null` = unset (request Origin). */
  webhookBaseUrl: string | null
}

/** specs/settings R34: the search provider config (a SearXNG instance). */
export interface WebSearchSettings {
  baseUrl: string
  enabled: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseLaunchBehavior(value: unknown): LaunchBehavior | null {
  return value === 'reopen' || value === 'home' ? value : null
}

export function parseSendKey(value: unknown): SendKey | null {
  return value === 'enter' || value === 'modEnter' ? value : null
}

export function parseDir(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function parseBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

/** specs/settings R34: `client.webSearch`; anything malformed reads as none. */
export function parseWebSearch(value: unknown): WebSearchSettings | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const baseUrl = typeof record.baseUrl === 'string' ? record.baseUrl.trim() : ''
  if (baseUrl === '' || !/^https?:\/\//.test(baseUrl)) return null
  return { baseUrl, enabled: record.enabled !== false }
}

/**
 * Shortcut overrides under `shortcuts.bindings`: an object keyed by known
 * action ids whose values are single key characters. Anything else in the
 * record is ignored so an older schema cannot break the page.
 */
export function parseShortcutBindings(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const bindings: Record<string, string> = {}
  for (const [id, key] of Object.entries(value)) {
    if ((SHORTCUT_BINDING_KEYS as readonly string[]).includes(id) && typeof key === 'string' && key !== '') {
      bindings[id] = key
    }
  }
  return bindings
}

/** Per-row enable states (`shortcuts.enabled`); unknown ids are dropped. */
export function parseShortcutEnabled(value: unknown): Record<string, boolean> {
  if (!isRecord(value)) return {}
  const enabled: Record<string, boolean> = {}
  for (const [id, state] of Object.entries(value)) {
    if ((SHORTCUT_BINDING_KEYS as readonly string[]).includes(id) && typeof state === 'boolean') {
      enabled[id] = state
    }
  }
  return enabled
}

/** The 数字快捷键 mode; anything malformed reads as unset (the default). */
export function parseShortcutNumberMode(value: unknown): 'conversation' | 'off' | null {
  return value === 'conversation' || value === 'off' ? value : null
}

/** Reads this project's keys out of a fetched `client` group. */
export function parseClientPreferences(client: Record<string, unknown>): ClientPreferences {
  return {
    launchBehavior: parseLaunchBehavior(client[CLIENT_KEYS.launchBehavior]),
    defaultWorkspaceDir: parseDir(client[CLIENT_KEYS.defaultWorkspaceDir]),
    sendKey: parseSendKey(client[CLIENT_KEYS.sendKey]),
    notifyApproval: parseBoolean(client[CLIENT_KEYS.notifyApproval]),
    notifyRunFailed: parseBoolean(client[CLIENT_KEYS.notifyRunFailed]),
    shortcutBindings: parseShortcutBindings(client[CLIENT_KEYS.shortcutBindings]),
    shortcutEnabled: parseShortcutEnabled(client[CLIENT_KEYS.shortcutEnabled]),
    shortcutNumberMode: parseShortcutNumberMode(client[CLIENT_KEYS.shortcutNumberMode]),
    backupDir: parseDir(client[CLIENT_KEYS.backupDir]),
    lastBackupFile: parseDir(client[CLIENT_KEYS.lastBackupFile]),
    webSearch: parseWebSearch(client[CLIENT_KEYS.webSearch]),
    // Card W5: any non-empty string stands (the server trims and falls back
    // to the request Origin when unset); a malformed value reads as unset.
    webhookBaseUrl: parseDir(client[CLIENT_KEYS.webhookBaseUrl]),
  }
}

/**
 * Patches specific keys inside the `client` group without clobbering the
 * sibling keys (notably the tab bar's `tabs` payload): the document is
 * re-read first and the previous values of the untouched keys are carried
 * over — PATCH replaces the whole group (S-14 R4).
 */
let clientPatches: Promise<void> = Promise.resolve()

export function patchClientKeys(
  api: Api,
  keys: Record<string, unknown>,
): Promise<void> {
  // Two saves fired back to back both used to read the same stored document,
  // so the second wrote the first one's field back. They run one after another.
  const run = clientPatches.then(async () => {
    const doc = await api.settings.getSettings()
    await api.settings.updateSettings({ client: { ...doc.client, ...keys } })
  })
  clientPatches = run.catch(() => undefined)
  return run
}
