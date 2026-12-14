// R142 〔2026-12-13 补 · 代码审查〕 acceptance: the §9.4 'reopen' launch
// behaviour actually reopens the last session. The main shell persists the
// open session path to localStorage (lastSessionPath.ts) and the boot
// decision navigates to it from the root landing `/`; the home route's
// empty-session bootstrap holds off until the decision resolves
// (launchGate.ts), so no stray empty session is minted on the way.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { createEventPump, createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import {
  lastSessionPath,
  rememberLastSessionPath,
  resetLastSessionPathForTests,
} from './lastSessionPath.js'
import { launchGateBlocksBootstrap, resetLaunchGateForTests } from './launchGate.js'
import { resetLaunchNavigation } from './shell.js'
import { App } from './App.js'

beforeAll(async () => {
  await initI18n()
})

const SESSION = makeSession({ title: '上次的会话' })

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

function handlerWith(client: Record<string, unknown>): FetchHandler {
  const world = chatWorld({ sessions: [SESSION], detail: SESSION })
  const doc = docWith(client)
  return (request) => {
    if (request.url.pathname === '/api/v1/health') {
      return jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
    }
    if (request.url.pathname === '/api/v1/setup/status') {
      return jsonResponse(200, { needsSetup: false })
    }
    if (request.url.pathname === '/api/v1/settings') {
      return jsonResponse(200, doc)
    }
    return world.handler(request)
  }
}

beforeEach(() => {
  resetLaunchNavigation()
  resetLaunchGateForTests()
  resetLastSessionPathForTests()
  window.history.pushState({}, '', '/')
})

afterEach(cleanup)

describe('launch behaviour reopen (R142)', () => {
  it("boots into the stored last session when launchBehavior is 'reopen' (default)", async () => {
    rememberLastSessionPath(`/sessions/${SESSION.id}`, '')
    const { api } = createFakeApi(handlerWith({}))
    const pump = createEventPump()
    render(<App api={api} platform={undefined} events={{ connect: pump.connect }} />)
    expect(await screen.findByRole('heading', { name: '上次的会话' }, { timeout: 3000 })).toBeTruthy()
    expect(window.location.pathname).toBe(`/sessions/${SESSION.id}`)
  })

  it('lets the home page bootstrap again after a reopen launch', async () => {
    // The hold on the home bootstrap is for the root landing only. Coming
    // back to `/` later (返回 from the settings, a new session) must not sit
    // on a page that never loads.
    rememberLastSessionPath(`/sessions/${SESSION.id}`, '')
    const { api } = createFakeApi(handlerWith({}))
    const pump = createEventPump()
    render(<App api={api} platform={undefined} events={{ connect: pump.connect }} />)
    await screen.findByRole('heading', { name: '上次的会话' }, { timeout: 3000 })
    // The hold is on: a home bootstrap now would be blocked.
    expect(launchGateBlocksBootstrap()).toBe(true)
    window.history.pushState({}, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await waitFor(() => {
      expect(launchGateBlocksBootstrap()).toBe(false)
    })
  })

  it("stays on the new-session landing when launchBehavior is 'home'", async () => {
    rememberLastSessionPath(`/sessions/${SESSION.id}`, '')
    const { api } = createFakeApi(handlerWith({ 'general.launchBehavior': 'home' }))
    const pump = createEventPump()
    render(<App api={api} platform={undefined} events={{ connect: pump.connect }} />)
    // The home landing either re-enters or mints an empty session — the
    // stored path must NOT be followed (no 上次的会话 heading).
    await screen.findByRole('heading', { name: '新会话' }, { timeout: 3000 })
    expect(window.location.pathname).not.toBe(`/sessions/${SESSION.id}`)
  })

  it('honors a deep-link landing and never replays the decision later', async () => {
    rememberLastSessionPath(`/sessions/${SESSION.id}`, '')
    const { api } = createFakeApi(handlerWith({}))
    const pump = createEventPump()
    window.history.pushState({}, '', '/workflows')
    render(<App api={api} platform={undefined} events={{ connect: pump.connect }} />)
    await screen.findByRole('heading', { name: '工作流' }, { timeout: 3000 })
    expect(window.location.pathname).toBe('/workflows')
  })

  it('persists only session routes and validates the stored path', () => {
    rememberLastSessionPath('/sessions/s_abc', '')
    expect(lastSessionPath()).toBe('/sessions/s_abc')
    rememberLastSessionPath('/settings/general', '')
    expect(lastSessionPath()).toBeNull()
    rememberLastSessionPath('/sessions/s_x', '?panel=1')
    expect(lastSessionPath()).toBe('/sessions/s_x?panel=1')
  })
})
