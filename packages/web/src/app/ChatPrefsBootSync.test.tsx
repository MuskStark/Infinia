// Card U21 (specs/web/SPEC.md R151 ①): the boot feed — `useShellBoot`'s
// settings fetch hands the client group to the chat-preference store once per
// page load, so the server's cross-launch truth replaces the persisted local
// store on boot. Modeled on LaunchBehavior.test.tsx (same app boot harness).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_BUDGET_SETTINGS,
  DEFAULT_CONTEXT_SETTINGS,
  DEFAULT_MEMORY_SETTINGS,
  type SettingsDocument,
} from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { CHAT_PREF_KEYS, useChatPrefsStore } from '../state/chatPrefs.js'
import { createFakeApi, jsonResponse } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import { resetLaunchNavigation } from './shell.js'
import { App } from './App.js'

beforeAll(async () => {
  await initI18n()
})

const SESSION = makeSession({ title: '会话 A' })

function docWith(client: Record<string, unknown>): SettingsDocument {
  return {
    appearance: { theme: 'light', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client,
    system: { dataDir: '/data', version: '0.0.0-test' },
  }
}

function bootWithClient(client: Record<string, unknown>): void {
  const world = chatWorld({ sessions: [SESSION], detail: SESSION })
  const doc = docWith(client)
  const { api } = createFakeApi((request) => {
    if (request.url.pathname === '/api/v1/health') return jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
    if (request.url.pathname === '/api/v1/setup/status') return jsonResponse(200, { needsSetup: false })
    if (request.url.pathname === '/api/v1/settings') return jsonResponse(200, doc)
    return world.handler(request)
  })
  window.history.pushState({}, '', `/sessions/${SESSION.id}`)
  render(<App api={api} platform={undefined} />)
}

beforeEach(() => {
  resetLaunchNavigation()
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
  window.history.pushState({}, '', '/')
})

afterEach(() => {
  cleanup()
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
})

describe('chat preference boot sync (R151 ①)', () => {
  it('the fetched client group replaces the store once per page load', async () => {
    bootWithClient({ [CHAT_PREF_KEYS.menuStyle]: 'native', [CHAT_PREF_KEYS.serifFont]: true })
    expect(await screen.findByRole('heading', { name: '会话 A' }, { timeout: 3000 })).toBeTruthy()
    expect(useChatPrefsStore.getState().prefs.menuStyle).toBe('native')
    expect(useChatPrefsStore.getState().prefs.serifFont).toBe(true)
    // Unset keys keep the upstream defaults.
    expect(useChatPrefsStore.getState().prefs.wideMode).toBe(false)
  })
})
