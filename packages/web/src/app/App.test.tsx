// Full assembly smoke test: PlatformProvider + QueryClientProvider + the
// F2.1 Api/event-stream seam + the F6.1 StartupGate + router render the home
// chat page — the exact composition main.tsx boots, with the Api and stream
// injected so no real network is touched. Since the gate went in (F6.1) the
// injected Api must also answer GET /health and GET /setup/status before the
// router mounts, so this test exercises the gate pass-through end to end.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { createEventPump, createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import { App } from './App.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('App', () => {
  it('boots through the startup gate and renders the home route (new-session chat page)', async () => {
    // R109 (card U17): `/` boots into the empty session the list holds, so
    // the assembled app lands with live header controls, not static entries.
    const empty = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [empty], detail: empty })
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/health') {
        return jsonResponse(200, { status: 'ok', version: '0.0.0-test' })
      }
      if (request.url.pathname === '/api/v1/setup/status') {
        return jsonResponse(200, { needsSetup: false })
      }
      return world.handler(request)
    }
    const { api } = createFakeApi(handler)
    const pump = createEventPump()
    render(<App api={api} platform={undefined} events={{ connect: pump.connect }} />)
    expect(await screen.findByRole('heading', { name: '新会话' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: '选择模型' })).toBeTruthy()
  })
})
