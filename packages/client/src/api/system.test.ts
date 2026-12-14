import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// System routes: notifications (R26 read), logs, update status + install
// (R27 polling, UPDATE_CONFLICT).

const NOTIFICATION = {
  id: 'q_1',
  level: 'question',
  title: '选一个方案',
  createdAt: '2026-12-01T08:00:00Z',
}
const LOG = {
  ts: '2026-12-01T08:00:00Z',
  level: 'warn',
  scope: 'workspace',
  message: 'revert skipped locked file',
}
const UPDATE = {
  currentVersion: '2.0.0',
  latestVersion: '2.1.0',
  status: 'downloading',
  progress: 40,
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({
      fetch: ctx.fetchImpl,
      baseUrl: ctx.baseUrl,
      token: ctx.token,
    }),
  }
}

describe('system api', () => {
  it('lists notifications with the unread filter', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { items: [NOTIFICATION], nextCursor: null }))
    const list = await api.system.listNotifications({
      unread: true,
      limit: 20,
    })
    expect(list.items[0]!.level).toBe('question')
    expect(requests[0]!.url.searchParams.get('unread')).toBe('true')
    expect(requests[0]!.url.searchParams.get('limit')).toBe('20')
  })

  it('marks explicit ids as read with 204 (R26)', async () => {
    const { api, requests } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.system.markNotificationsRead({ ids: ['n_1'] })).resolves.toBeUndefined()
    expect(requests[0]!.url.pathname).toBe('/api/v1/notifications/read')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ ids: ['n_1'] })
  })

  it('lists logs with a level filter', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { items: [LOG], nextCursor: null }))
    const logs = await api.system.listLogs({ level: 'warn', cursor: 'c4' })
    expect(logs.items[0]!.scope).toBe('workspace')
    expect(requests[0]!.url.searchParams.get('level')).toBe('warn')
    expect(requests[0]!.url.searchParams.get('cursor')).toBe('c4')
  })

  it('reads update status and installs with 202 (R27)', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname === '/api/v1/updates/install' ? jsonResponse(202, UPDATE) : jsonResponse(200, UPDATE),
    )
    const status = await api.system.getUpdateStatus()
    expect(status.status).toBe('downloading')
    const installed = await api.system.installUpdate()
    expect(installed.progress).toBe(40)
    expect(requests[1]!.method).toBe('POST')
  })

  it('reports UPDATE_CONFLICT when nothing is ready to install (R27)', async () => {
    const { api } = withApi(() => envelopeError(409, 'UPDATE_CONFLICT', 'no update available'))
    await expect(api.system.installUpdate()).rejects.toMatchObject({
      status: 409,
      code: 'UPDATE_CONFLICT',
    })
  })

  it('reads the usage summary with an optional window', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, {
        days: [
          {
            date: '2026-12-01',
            inputTokens: 210,
            outputTokens: 45,
            turns: 2,
            requests: 5,
          },
        ],
        models: [
          {
            modelId: 'm-alpha',
            inputTokens: 210,
            outputTokens: 45,
            requests: 3,
          },
        ],
        runs: { inputTokens: 60, outputTokens: 12, requests: 2 },
      }),
    )
    const summary = await api.system.getUsage({
      from: '2026-12-01',
      to: '2026-12-07',
    })
    expect(summary.days[0]!.turns).toBe(2)
    expect(summary.days[0]!.requests).toBe(5)
    expect(summary.models[0]!.modelId).toBe('m-alpha')
    // 〔2026-12-13 补〕the run-attributed totals ride the same response.
    expect(summary.runs).toEqual({
      inputTokens: 60,
      outputTokens: 12,
      requests: 2,
    })
    expect(requests[0]!.url.pathname).toBe('/api/v1/usage')
    expect(requests[0]!.url.searchParams.get('from')).toBe('2026-12-01')
    expect(requests[0]!.url.searchParams.get('to')).toBe('2026-12-07')
    const unwindowed = await withApi(() =>
      jsonResponse(200, {
        days: [],
        models: [],
        runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
      }),
    )
    await unwindowed.api.system.getUsage()
    expect(unwindowed.requests[0]!.url.search).toBe('')
    // S-15 R41b: the breakdown rides its own route with the same window params.
    const breakdown = withApi((request) => {
      void request
      return jsonResponse(200, { modelDays: [], sessions: [] })
    })
    expect(await breakdown.api.system.getUsageBreakdown({ from: '2026-12-01' })).toEqual({
      modelDays: [],
      sessions: [],
    })
    expect(breakdown.requests[0]!.url.pathname).toBe('/api/v1/usage/breakdown')
    expect(breakdown.requests[0]!.url.searchParams.get('from')).toBe('2026-12-01')
  })

  it('translateText posts the text and the target onto /api/v1/translate (specs/settings R43)', async () => {
    const translated = withApi(() => jsonResponse(200, { text: '你好', modelId: 'm-translate' }))
    expect(
      await translated.api.system.translateText({
        text: 'Hello',
        target: '中文',
      }),
    ).toEqual({
      text: '你好',
      modelId: 'm-translate',
    })
    expect(translated.requests[0]!.method).toBe('POST')
    expect(translated.requests[0]!.url.pathname).toBe('/api/v1/translate')
    expect(JSON.parse(translated.requests[0]!.bodyText!)).toEqual({
      text: 'Hello',
      target: '中文',
    })
  })
})
