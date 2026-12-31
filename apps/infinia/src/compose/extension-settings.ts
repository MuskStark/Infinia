import {
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_NOTIFICATION_POLICY,
  DEFAULT_RETRY_SETTINGS,
  AgentSettingsSchema,
  DesktopSettingsSchema,
  NotificationPolicySchema,
  RetrySettingsSchema,
  extensionGroup,
  mergeExtensionSettings,
  DEFAULT_MODEL_ROLES,
  parseModelRoles,
} from '@infinia/v2-protocol'
import type {
  AgentSettings,
  DesktopSettings,
  ModelRoles,
  NotificationPolicy,
  RetrySettings,
  SettingsDocument,
} from '@infinia/v2-protocol'

/**
 * The feature-owned settings groups the composition root executes
 * (specs/settings R37–R40/R43, card 灰色设置〔2026-12-13 补〕): five sync holders
 * kept fresh at boot and by every settings patch (the same pattern as the
 * `context` holder of R35). Consumers read `.current` per request / per turn,
 * so a PATCH applies from the next stream / prompt assembly / notification
 * without a restart.
 */

export interface ExtensionSettingsRefs {
  /** specs/settings R37 — the desktop shell mirrors this over IPC. */
  desktop: { current: DesktopSettings }
  /** specs/settings R38 — the chat factory reads it per created port. */
  retry: { current: RetrySettings }
  /** specs/settings R39 — the prompt seam reads it per turn. */
  agent: { current: AgentSettings }
  /** specs/settings R40 — the notification producers gate on it. */
  notifications: { current: NotificationPolicy }
  /** specs/settings R43/R44 — the 快速模型 / 翻译模型 / 子代理模型 roles. */
  models: { current: ModelRoles }
}

export function createExtensionSettingsRefs(): ExtensionSettingsRefs {
  return {
    desktop: { current: { ...DEFAULT_DESKTOP_SETTINGS } },
    retry: { current: { ...DEFAULT_RETRY_SETTINGS } },
    agent: { current: { ...DEFAULT_AGENT_SETTINGS } },
    notifications: { current: { ...DEFAULT_NOTIFICATION_POLICY } },
    models: { current: { ...DEFAULT_MODEL_ROLES } },
  }
}

/** Refreshes all five holders from a settings document (boot + every patch). */
export function readExtensionSettings(document: SettingsDocument, refs: ExtensionSettingsRefs): void {
  refs.desktop.current = mergeExtensionSettings(DesktopSettingsSchema, DEFAULT_DESKTOP_SETTINGS, extensionGroup(document, 'ext.desktop'))
  refs.retry.current = mergeExtensionSettings(RetrySettingsSchema, DEFAULT_RETRY_SETTINGS, extensionGroup(document, 'ext.retry'))
  refs.agent.current = mergeExtensionSettings(AgentSettingsSchema, DEFAULT_AGENT_SETTINGS, extensionGroup(document, 'ext.agent'))
  refs.notifications.current = mergeExtensionSettings(NotificationPolicySchema, DEFAULT_NOTIFICATION_POLICY, extensionGroup(document, 'ext.notifications'))
  refs.models.current = parseModelRoles(extensionGroup(document, 'ext.models'))
}

/**
 * The prompt-side directive for `ext.agent.replyLanguage` (specs/settings
 * R39): `follow` contributes nothing; anything else asks the model to reply
 * in that language. English data — prompts are not user-facing copy.
 */
export function replyLanguageSectionOf(settings: AgentSettings): string | null {
  const language = settings.replyLanguage.trim()
  if (language === '' || language === 'follow') return null
  return `Reply language: write every response to the user in ${language}, regardless of the language they use (code, identifiers and quoted file content stay verbatim).`
}
