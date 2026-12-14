// Server-data hooks for the settings pages (F4.8–F4.11, R28): the settings
// document projected onto the pieces pages need, the provider/model catalogs
// for the default-model picker, the update status with polling, and the
// health probe for the about page. Query keys mirror the protocol resources;
// the settings key is shared with the chat page so one fetch serves both.
import { useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import {
  DEFAULT_AGENT_SETTINGS,
  parseModelRoles,
  type ModelRoles,
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_NOTIFICATION_POLICY,
  DEFAULT_RETRY_SETTINGS,
  AgentSettingsSchema,
  DesktopSettingsSchema,
  NotificationPolicySchema,
  RetrySettingsSchema,
  extensionGroup,
  mergeExtensionSettings,
  parseDataSettings,
} from '@infinia/v2-protocol'
import type {
  AgentSettings,
  ChatSettings,
  DataSettings,
  DesktopSettings,
  MemorySettings,
  Model,
  NotificationPolicy,
  RetrySettings,
  SettingsDocument,
  UpdateStatus,
  UsageSummary,
  Workspace,
} from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'
import { SETTINGS_QUERY_KEY, WORKSPACE_QUERY_KEY } from '../chat/session/queries.js'
import { MODELS_QUERY_KEY, fetchAllPages } from '../chat/header/useSessionModelAndSandbox.js'
import type { ClientPreferences } from './clientSettings.js'
import { parseClientPreferences } from './clientSettings.js'

export const UPDATES_QUERY_KEY = ['updates'] as const
export const HEALTH_QUERY_KEY = ['health'] as const
export const USAGE_QUERY_KEY = ['usage'] as const

/**
 * GET /usage — the per-day / per-model token totals folded from the session
 * logs (S-15 「系统」row, R41). Refetched when the settings page remounts;
 * the summary itself is aggregated server-side, so no local accumulation.
 */
export function useUsageQuery(api: Api | null) {
  return useQuery<UsageSummary, ApiError>({
    queryKey: USAGE_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useUsageQuery requires an ApiProvider above the component.')
      }
      return api.system.getUsage({}, { signal })
    },
    enabled: api !== null,
  })
}

/**
 * The `client`-group preferences this project persists (F4.8/F4.9). Disabled
 * without an Api — pages then render with unset values and skip persistence.
 */
export function useClientPreferences(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, ClientPreferences>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useClientPreferences requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => parseClientPreferences(document.client),
  })
}

/**
 * The `chat` group of the settings document (specs/web R28): the default
 * model id (`null` = unset) and the default sandbox level the header
 * pickers resolve against. Shares the settings query key, so one fetch
 * serves this page and the chat header.
 */
export function useChatSettings(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, ChatSettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useChatSettings requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => document.chat,
  })
}

/** `ext.models` (specs/settings R43): the 快速模型 / 翻译模型 roles. */
export function useModelRoles(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, ModelRoles>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useModelRoles requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => parseModelRoles(extensionGroup(document, 'ext.models')),
  })
}

/**
 * Every synced model across providers (`GET /models`, cursor-paginated) —
 * the exact list source the chat header's model picker reads, through the
 * same query key (specs/web R28): a model synced on the providers page
 * shows up here and in the header without a refetch.
 */
export function useAllModelsQuery(api: Api | null) {
  return useQuery<Model[], ApiError>({
    queryKey: MODELS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useAllModelsQuery requires an ApiProvider above the component.')
      }
      return fetchAllPages((cursor, pageSignal) => api.providers.listModels({ cursor }, { signal: pageSignal }), signal)
    },
    enabled: api !== null,
  })
}

/**
 * The server-persisted `memory` group (specs/web R8, card W1). The client
 * parses the document through `SettingsDocumentSchema`, so a pre-C29 document
 * reads as the defaults (`DEFAULT_MEMORY_SETTINGS`) even if the server omits
 * the group.
 */
export function useMemorySettings(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, MemorySettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useMemorySettings requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => document.memory,
  })
}

/**
 * The server-persisted `context` group (specs/settings R35, specs/web R86
 * 〔2026-12-13 修订〕): the context-management thresholds the general page's
 * context card edits. A document without the group reads as the defaults.
 */
export function useContextSettings(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, SettingsDocument['context']>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useContextSettings requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => document.context,
  })
}

/** The read-only runtime group (data dir, version) of the settings document. */
export function useSystemSettings(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, SettingsDocument['system']>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useSystemSettings requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => document.system,
  })
}

/**
 * GET /workspace — the app-level root binding (specs/web R32, card W9): the
 * permissions page derives the rules-file path from it. Shares the chat
 * workspace query key, so the binding is fetched once for the whole app.
 * Disabled without an Api — the page then shows the root-relative path.
 */
export function useWorkspaceBinding(api: Api | null) {
  return useQuery<Workspace, ApiError>({
    queryKey: WORKSPACE_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useWorkspaceBinding requires an ApiProvider above the component.')
      }
      return api.workspace.getWorkspace({}, { signal })
    },
    enabled: api !== null,
  })
}

/**
 * GET /updates with polling while the host is checking or downloading
 * (S-14: progress arrives only via polling — the logs/update domains emit no
 * protocol events). Polling stops on the terminal states.
 */
export function useUpdateStatusQuery(api: Api | null) {
  return useQuery<UpdateStatus, ApiError>({
    queryKey: UPDATES_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useUpdateStatusQuery requires an ApiProvider above the component.')
      }
      return api.system.getUpdateStatus({ signal })
    },
    enabled: api !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'checking' || status === 'downloading' ? 1000 : false
    },
  })
}

/**
 * The feature-owned settings groups this card set owns (specs/settings
 * R37–R40): read through `extensionGroup` and merged over the schema's
 * defaults field by field, so a document without the group (or with a
 * mistyped field) renders the defaults. PATCH discipline is the caller's
 * (whole-group replacement).
 */
export function useDesktopSettingsGroup(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, DesktopSettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useDesktopSettingsGroup requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) =>
      mergeExtensionSettings(DesktopSettingsSchema, DEFAULT_DESKTOP_SETTINGS, extensionGroup(document, 'ext.desktop')),
  })
}

/** `ext.retry` (specs/settings R38): the model-retry card's group. */
export function useRetrySettings(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, RetrySettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useRetrySettings requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) =>
      mergeExtensionSettings(RetrySettingsSchema, DEFAULT_RETRY_SETTINGS, extensionGroup(document, 'ext.retry')),
  })
}

/** `ext.agent` (specs/settings R39): reply language + developer mode. */
export function useAgentSettings(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, AgentSettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useAgentSettings requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) =>
      mergeExtensionSettings(AgentSettingsSchema, DEFAULT_AGENT_SETTINGS, extensionGroup(document, 'ext.agent')),
  })
}

/** `ext.notifications` (specs/settings R40): the notification policy. */
export function useNotificationPolicy(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, NotificationPolicy>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useNotificationPolicy requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) =>
      mergeExtensionSettings(
        NotificationPolicySchema,
        DEFAULT_NOTIFICATION_POLICY,
        extensionGroup(document, 'ext.notifications'),
      ),
  })
}

/**
 * `ext.data` (specs/settings R41, 数据设置接线卡): the data page's group —
 * lean backup, the two retentions and the backup-target configs. Read through
 * the protocol's own lenient parser; PATCH discipline is the caller's
 * (whole-group replacement through `patchExtensionGroup`).
 */
export function useDataSettingsGroup(api: Api | null) {
  return useQuery<SettingsDocument, ApiError, DataSettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useDataSettingsGroup requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => parseDataSettings(extensionGroup(document, 'ext.data')),
  })
}
