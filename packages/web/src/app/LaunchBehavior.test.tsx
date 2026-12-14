// §9.4 新增待办「general.launchBehavior 尚未被启动门读取」: after the F6.1
// gate completes, the launch behaviour navigates — 'home' goes to the
// new-session page, the default 'reopen' keeps the opened page (no tab
// snapshot exists any more, R104 — the URL is the only opened state). The
// decision runs once per page load.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { createEventPump, createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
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
    // specs/projects R9 (card P1): the new settings group.
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client,
    system: { dataDir: '/data', version: '0.0.0-test' },
  }
}

// An empty session for the R109 home-route boot to re-enter (card U17).
const EMPTY = makeSession({ id: 's_empty', title: '', createdAt: '2026-12-01T07:00:00Z', updatedAt: '2026-12-01T07:00:00Z' })

function handlerWith(client: Record<string, unknown>): FetchHandler {
  const world = chatWorld({ sessions: [SESSION, EMPTY], detail: SESSION })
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
    // The R109 boot's landing session answers its own detail (chatWorld's
    // single-detail world only knows the opened session).
    if (request.url.pathname === `/api/v1/sessions/${EMPTY.id}`) {
      return jsonResponse(200, EMPTY)
    }
    return world.handler(request)
  }
}

/** Boots the app at the session URL; `landing` names the page to wait for. */
async function bootAtSessionPage(
  client: Record<string, unknown>,
  landing: 'session' | 'home',
): Promise<void> {
  window.history.pushState({}, '', `/sessions/${SESSION.id}`)
  const { api } = createFakeApi(handlerWith(client))
  const pump = createEventPump()
  render(<App api={api} platform={undefined} events={{ connect: pump.connect }} />)
  if (landing === 'session') {
    // The gate passed and the session page mounted with its title.
    expect(await screen.findByRole('heading', { name: SESSION.title }, { timeout: 3000 })).toBeTruthy()
    return
  }
  // 'home': the gate passes, the shell reads the preference and navigates to
  // `/`, whose R109 boot (card U17) re-enters the empty session — the
  // 新会话 crumb replaces the opened session before its heading settles.
  expect(await screen.findByRole('heading', { name: '新会话' }, { timeout: 3000 })).toBeTruthy()
}

beforeEach(() => {
  resetLaunchNavigation()
  window.history.pushState({}, '', '/')
})

afterEach(cleanup)

describe('launch behaviour (§9.4)', () => {
  it("launchBehavior 'home' navigates to the new-session entry after the gate (R109: the boot lands in the empty session)", async () => {
    await bootAtSessionPage({ 'general.launchBehavior': 'home' }, 'home')
    expect(window.location.pathname).toBe(`/sessions/${EMPTY.id}`)
  })

  it("the default ('reopen', unset) keeps the restored page", async () => {
    await bootAtSessionPage({}, 'session')
    expect(window.location.pathname).toBe(`/sessions/${SESSION.id}`)
  })
})
