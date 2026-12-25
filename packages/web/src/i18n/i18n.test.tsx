// Card F0.7 acceptance, updated by F2.1: switching language takes effect
// without a reload (same rendered tree updates) and persists to
// localStorage; en resources are lazily loaded via dynamic import, so this
// also proves the lazy path works. The home route is the chat page now, so
// it renders through the provider harness with a fake Api and no network.
import { act, cleanup, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { createEventPump, renderChatRoute, replayPumpConnect } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import { changeAppLanguage, DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY } from './index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

afterAll(async () => {
  await changeAppLanguage(DEFAULT_LANGUAGE)
})

describe('i18n', () => {
  it('switches language without a reload', async () => {
    // R109 (card U17): `/` boots into the empty session; the greeting (R84,
    // gated on the replay boundary by R146) renders inside it, so both probes
    // survive the language switch. The replay helper answers the per-session
    // replay with an immediate boundary — a fresh empty session's server truth.
    const empty = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [empty], detail: empty })
    renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })
    expect(await screen.findByRole('heading', { name: '新会话' })).toBeTruthy()
    // R82 dropped the list column's 会话 heading; the welcome line (R84) is
    // the same-tree level-2 probe now.
    expect(screen.getByRole('heading', { name: '今天想做点什么？', level: 2 })).toBeTruthy()

    await act(async () => {
      await changeAppLanguage('en')
    })

    expect(await screen.findByRole('heading', { name: 'New session' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '新会话' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'What would you like to do today?', level: 2 })).toBeTruthy()
    // The document language follows a switch too (E179b).
    expect(document.documentElement.lang).toBe('en')
  })

  it('persists the chosen language to localStorage', () => {
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en')
  })
})
