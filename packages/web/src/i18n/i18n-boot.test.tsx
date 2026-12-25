// E179b (specs/web R86, 2026-12-23): the app boots in the language it saved.
// The bug found while capturing the website shots: `initI18n` restored the
// stored language as `lng` but only `changeAppLanguage` ever loaded a
// non-default bundle, so an app saved as English booted in Chinese until the
// user switched by hand. This file is the boot probe on its own: a fresh
// module instance per file, the stored language written BEFORE `initI18n`.
import { cleanup, screen } from '@testing-library/react'
import i18next from 'i18next'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { initI18n, LANGUAGE_STORAGE_KEY } from './index.js'
import { createEventPump, renderChatRoute, replayPumpConnect } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'

afterEach(cleanup)

afterAll(async () => {
  localStorage.clear()
})

describe('E179b the saved language at boot', () => {
  it('boots in English when English was saved, without any switch', async () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en')
    await initI18n()
    expect(i18next.hasResourceBundle('en', 'translation')).toBe(true)
    expect(i18next.language).toBe('en')
    // The document language follows the UI language (it used to stay zh-CN).
    expect(document.documentElement.lang).toBe('en')
    const empty = makeSession({ id: 's_boot_en', title: '' })
    const world = chatWorld({ sessions: [empty], detail: empty })
    renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })
    expect(await screen.findByRole('heading', { name: 'New session' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '新会话' })).toBeNull()
  })
})
