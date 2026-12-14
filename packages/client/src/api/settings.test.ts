import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Settings routes: the full document with the read-only system group, the
// patch groups (R25), and INVALID_KEY for touching system or unknown keys.

const DOCUMENT = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: { tabs: ['s_1'] },
  system: { dataDir: '/home/u/.infinia', version: '2.0.0' },
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('settings api', () => {
  it('reads the full document', async () => {
    const { api } = withApi(() => jsonResponse(200, DOCUMENT))
    const settings = await api.settings.getSettings()
    expect(settings.appearance.theme).toBe('system')
    expect(settings.chat.defaultModelId).toBeNull()
    expect(settings.system.version).toBe('2.0.0')
  })

  it('patches partial groups and replaces the client group (R25)', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'PATCH'
        ? jsonResponse(200, { ...DOCUMENT, appearance: { ...DOCUMENT.appearance, theme: 'dark' } })
        : jsonResponse(200, DOCUMENT),
    )
    const patched = await api.settings.updateSettings({
      appearance: { theme: 'dark' },
      client: { tabs: [] },
    })
    expect(patched.appearance.theme).toBe('dark')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      appearance: { theme: 'dark' },
      client: { tabs: [] },
    })
  })

  it('reports INVALID_KEY when the server rejects a key (R25)', async () => {
    const { api } = withApi(() =>
      envelopeError(400, 'INVALID_KEY', 'system is read-only', { path: 'system' }),
    )
    // The typed body cannot carry `system`; the mapping of the server's
    // rejection is what this asserts.
    await expect(api.settings.updateSettings({})).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_KEY',
      details: { path: 'system' },
    })
  })
})
