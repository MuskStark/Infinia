import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, jsonResponse } from './test-support.js'

// Data api (specs/settings R41): request shapes and the secret write-only
// contract — the secret routes PUT/DELETE and nothing reads a value back.

const EXPORT = {
  format: 'infinia-data-export',
  version: 1,
  exportedAt: '2026-12-13T00:00:00.000Z',
  keys: { 'settings/document': { a: 1 } },
} as const

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('data api', () => {
  it('reads the data-directory state and records a move (specs/settings R42)', async () => {
    const { api, requests } = withApi((request) =>
      jsonResponse(200, request.method === 'GET' ? { pending: null, error: null } : { restartRequired: true }),
    )
    expect(await api.data.dataDirectory()).toEqual({ pending: null, error: null })
    expect(await api.data.moveDataDirectory({ directory: '/moved' })).toEqual({ restartRequired: true })
    expect(requests[1]!.url.pathname).toBe('/api/v1/data/directory')
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ directory: '/moved' })
  })

  it('exports and imports the configuration document', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'GET'
        ? jsonResponse(200, EXPORT)
        : jsonResponse(200, { imported: 2 }),
    )
    expect(await api.data.exportData()).toEqual(EXPORT)
    const imported = await api.data.importData({ data: EXPORT, mode: 'replace' })
    expect(imported).toEqual({ imported: 2 })
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ data: EXPORT, mode: 'replace' })
  })

  it('backup sends the directory; restore posts the staged payload', async () => {
    const { api, requests } = withApi((request) =>
      jsonResponse(200, request.method === 'POST' && request.url.pathname.endsWith('/backup')
        ? { file: 'infinia-backup-x.zip', bytes: 10, dataBase64: 'AAEC' }
        : { staged: true }),
    )
    const backup = await api.data.backupData({ directory: '/tmp/bk' })
    expect(backup).toEqual({ file: 'infinia-backup-x.zip', bytes: 10, dataBase64: 'AAEC' })
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ directory: '/tmp/bk' })
    const staged = await api.data.restoreData({ file: '/tmp/bk/infinia-backup-x.zip' })
    expect(staged).toEqual({ staged: true })
  })

  it('maintenance answers and the archive purge reports the count', async () => {
    const { api } = withApi((request) => {
      const path = request.url.pathname
      if (path.endsWith('/cache/clear')) return jsonResponse(200, { cleared: true })
      if (path.endsWith('/reset')) return jsonResponse(200, { reset: true })
      if (path.endsWith('/archive/purge')) return jsonResponse(200, { purged: 3 })
      return jsonResponse(200, { markdown: '# x' })
    })
    expect(await api.data.clearCache()).toEqual({ cleared: true })
    expect(await api.data.resetData()).toEqual({ reset: true })
    expect(await api.data.purgeArchived()).toEqual({ purged: 3 })
    expect(await api.data.exportMarkdown({})).toEqual({ markdown: '# x' })
  })

  it('targets: list, test, backup, restore and the write-only secret', async () => {
    const { api, requests } = withApi((request) => {
      const url = request.url.pathname
      if (url.endsWith('/targets')) {
        return jsonResponse(200, { items: [{ target: 'webdav', configured: true, hasSecret: true }, { target: 'nutstore', configured: false, hasSecret: false }] })
      }
      if (url.includes('/secret')) return new Response(null, { status: 204 })
      if (url.includes('/backup')) return jsonResponse(200, { file: 'infinia-backup.zip' })
      if (url.includes('/restore')) return jsonResponse(200, { staged: true })
      return jsonResponse(200, { ok: true })
    })
    expect(await api.data.listTargets()).toEqual({
      items: [
        { target: 'webdav', configured: true, hasSecret: true },
        { target: 'nutstore', configured: false, hasSecret: false },
      ],
    })
    expect(await api.data.testTarget('webdav')).toEqual({ ok: true })
    expect(await api.data.backupToTarget('nutstore')).toEqual({ file: 'infinia-backup.zip' })
    expect(await api.data.restoreFromTarget('webdav')).toEqual({ staged: true })
    await api.data.setTargetSecret('webdav', { secret: 'app-password' })
    await api.data.clearTargetSecret('nutstore')
    // The secret rides a PUT and is removed with DELETE; no GET ever touches
    // a secret route (RULES R23 policy).
    const put = requests.find((r) => r.method === 'PUT' && r.url.pathname.endsWith('/webdav/secret'))
    expect(JSON.parse(put?.bodyText ?? 'null')).toEqual({ secret: 'app-password' })
    expect(requests.some((r) => r.method === 'DELETE' && r.url.pathname.endsWith('/nutstore/secret'))).toBe(true)
    expect(requests.some((r) => r.method === 'GET' && r.url.pathname.includes('/secret'))).toBe(false)
  })
})
