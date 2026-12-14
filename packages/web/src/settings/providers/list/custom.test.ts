import { beforeAll, describe, expect, it } from 'vitest'
import i18next from 'i18next'
import type { Provider } from '@infinia/v2-protocol'

import { changeAppLanguage, initI18n } from '../../../i18n/index.js'
import { providerPresetOf, type ProviderPreset } from '../presets.js'
import {
  buildCustomProviderPayload,
  buildPresetInstancePayload,
  buildProviderCopyPayload,
} from './custom.js'

/**
 * Creation payload builders for the provider list (specs/web R54/R56/R57,
 * card C2). Behavioural cases adapted from Cherry Studio
 * `ProviderList/__tests__/customProviderCreation.test.ts` (AGPL-3.0; see
 * third_party/port-manifest.json) — the upstream multi-endpoint config map
 * collapsed to our single base URL, and the copy/preset-instance builders
 * cover what upstream's editor drawer did (E93/E96/E97). Card C11: the
 * copy-name suffix is localized through i18n like every user-facing string.
 */

describe('custom provider creation payload (card C2)', () => {
  beforeAll(async () => {
    await initI18n()
    await changeAppLanguage('zh')
  })

  it('trims the name and the base URL of a custom provider (cf. upstream trim cases)', () => {
    const payload = buildCustomProviderPayload({
      name: '  My Cloud  ',
      providerType: 'openai-compatible',
      baseUrl: '  https://api.example.com/v1  ',
    })
    expect(payload).toEqual({
      providerType: 'openai-compatible',
      name: 'My Cloud',
      baseUrl: 'https://api.example.com/v1',
    })
  })

  it('drops the base URL when the draft leaves it blank and never carries a key or preset link', () => {
    const payload = buildCustomProviderPayload({
      name: ' My Cloud ',
      providerType: 'anthropic',
      baseUrl: '   ',
    })
    expect(payload).toEqual({ providerType: 'anthropic', name: 'My Cloud' })
    expect(payload).not.toHaveProperty('apiKey')
    expect(payload).not.toHaveProperty('presetId')
    expect(payload).not.toHaveProperty('enabled')
  })

  it('builds the copy body: same facts, (副本) suffix, disabled, never a key (E93/R54)', () => {
    const provider: Provider = {
      id: 'p_2',
      providerType: 'openai-compatible',
      name: 'My Cloud',
      baseUrl: 'https://cloud.example.com/v1',
      hasApiKey: true,
    }
    const payload = buildProviderCopyPayload(provider, i18next.t)
    expect(payload).toEqual({
      providerType: 'openai-compatible',
      name: 'My Cloud (副本)',
      baseUrl: 'https://cloud.example.com/v1',
      enabled: false,
    })
    expect(payload).not.toHaveProperty('apiKey')
    expect(payload).not.toHaveProperty('presetId')
  })

  it('localizes the copy suffix through i18n (en: "(copy)", card C11)', async () => {
    await changeAppLanguage('en')
    try {
      const provider: Provider = {
        id: 'p_2',
        providerType: 'openai-compatible',
        name: 'My Cloud',
        hasApiKey: true,
      }
      const payload = buildProviderCopyPayload(provider, i18next.t)
      expect(payload.name).toBe('My Cloud (copy)')
      expect(payload.enabled).toBe(false)
    } finally {
      await changeAppLanguage('zh')
    }
  })

  it('keeps the preset link on a copy of a preset instance (R54)', () => {
    const instance: Provider = {
      id: 'p_1',
      providerType: 'openai-compatible',
      name: 'DeepSeek',
      presetId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      hasApiKey: true,
    }
    expect(buildProviderCopyPayload(instance, i18next.t)).toMatchObject({
      name: 'DeepSeek (副本)',
      presetId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      enabled: false,
    })
  })

  it('builds the preset-instance body from the catalogue defaults (E96/R56)', () => {
    const preset = providerPresetOf('deepseek') as ProviderPreset
    const payload = buildPresetInstancePayload(preset)
    expect(payload).toEqual({
      providerType: preset.providerType,
      name: preset.name,
      baseUrl: preset.defaultBaseUrl,
      presetId: preset.id,
      enabled: true,
    })
    expect(payload).not.toHaveProperty('apiKey')
  })
})
