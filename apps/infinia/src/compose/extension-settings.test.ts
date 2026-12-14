import {
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_NOTIFICATION_POLICY,
  DEFAULT_RETRY_SETTINGS,
} from '@infinia/v2-protocol'

import { describe, expect, it } from 'vitest'

import { createExtensionSettingsRefs, readExtensionSettings, replyLanguageSectionOf } from './extension-settings.js'

// specs/settings R37–R40 (card 灰色设置〔2026-12-13 补〕): the four ext.*
// holders — defaults when the group is absent, whole-group merge on patch,
// and the reply-language prompt directive.

describe('createExtensionSettingsRefs / readExtensionSettings', () => {
  it('holders start at the schema defaults', () => {
    const refs = createExtensionSettingsRefs()
    expect(refs.desktop.current).toEqual(DEFAULT_DESKTOP_SETTINGS)
    expect(refs.retry.current).toEqual(DEFAULT_RETRY_SETTINGS)
    expect(refs.agent.current).toEqual(DEFAULT_AGENT_SETTINGS)
    expect(refs.notifications.current).toEqual(DEFAULT_NOTIFICATION_POLICY)
  })

  it('reads stored groups over the defaults, field by field, tolerating mistyped values', () => {
    const refs = createExtensionSettingsRefs()
    readExtensionSettings(
      {
        ...({} as Parameters<typeof readExtensionSettings>[0]),
        'ext.desktop': { trayEnabled: false, proxyMode: 'custom', proxyServer: '127.0.0.1:7890', proxyModeBogus: 1 },
        'ext.retry': { enabled: true, maxRetries: 5 },
        'ext.agent': { replyLanguage: 'English', developerMode: true },
        'ext.notifications': { popupsMaster: true, popupUpdate: true },
      } as Parameters<typeof readExtensionSettings>[0],
      refs,
    )
    expect(refs.desktop.current.trayEnabled).toBe(false)
    expect(refs.desktop.current.proxyMode).toBe('custom')
    expect(refs.desktop.current.proxyServer).toBe('127.0.0.1:7890')
    expect(refs.desktop.current.launchOnBoot).toBe(false)
    expect(refs.retry.current.enabled).toBe(true)
    expect(refs.retry.current.maxRetries).toBe(5)
    expect(refs.retry.current.exponentialBackoff).toBe(true)
    expect(refs.retry.current.fallbackModel).toBeNull()
    expect(refs.agent.current).toEqual({ replyLanguage: 'English', developerMode: true })
    expect(refs.notifications.current.popupsMaster).toBe(true)
    expect(refs.notifications.current.popupUpdate).toBe(true)
    expect(refs.notifications.current.popupUsage).toBe(false)
    // A whole missing group falls back to the defaults.
    readExtensionSettings({} as Parameters<typeof readExtensionSettings>[0], refs)
    expect(refs.desktop.current).toEqual(DEFAULT_DESKTOP_SETTINGS)
  })
})

describe('replyLanguageSectionOf (R39)', () => {
  it('follow contributes nothing; a language contributes one directive', () => {
    expect(replyLanguageSectionOf({ replyLanguage: 'follow', developerMode: false })).toBeNull()
    expect(replyLanguageSectionOf({ replyLanguage: '', developerMode: false })).toBeNull()
    const section = replyLanguageSectionOf({ replyLanguage: 'English', developerMode: false })
    expect(section).toContain('English')
    expect(section).toContain('Reply language')
  })
})
