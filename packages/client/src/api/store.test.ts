import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Store routes (specs/store 接口表「本地宿主」, 11 routes). The install and
// local-install routes answer two success shapes: a 202 preview / inspection
// to confirm, a 201 record once confirmed.

const NOW = '2026-12-12T00:00:00.000Z'
const SHA = 'a'.repeat(64)

const ENTRY = {
  id: 'app.infinia.notes',
  name: 'Notes',
  summary: 'Plain text notes',
  description: '# Notes\nWrite plain text notes.',
  category: 'productivity',
  iconEmoji: null,
  tags: ['notes'],
  homepage: null,
  repository: null,
  publisher: { name: 'Infinia', verified: true },
  downloads: 3,
  latest: {
    version: '1.0.0',
    publishedAt: NOW,
    changelog: null,
    sha256: SHA,
    size: 1024,
    permissions: ['exec'],
    servers: 1,
    skills: 2,
  },
  versions: [],
}

const RECORD = {
  packageId: 'app.infinia.notes',
  version: '1.0.0',
  name: 'Notes',
  source: 'store',
  installedAt: NOW,
  sha256: SHA,
  servers: [{ id: 'notes', name: 'Notes' }],
  skills: ['summarize'],
}

const PREVIEW = { entry: ENTRY, installed: null, permissions: ['exec'], entitled: true }

const INSPECTION = {
  entry: {
    id: 'app.infinia.notes',
    name: 'Notes',
    description: 'Local notes package',
    version: '1.0.0',
    permissions: ['network'],
    servers: 1,
    skills: 0,
  },
  sha256: SHA,
  size: 2048,
  path: '/tmp/Notes-1.0.0.ipk',
}

const CONFIG = { url: 'https://cloud.infinia.app', storeKey: '', allowPrivate: false }

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('store api', () => {
  it('lists the catalog without a query string when called bare', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { items: [ENTRY], nextCursor: null, fetchedAt: NOW, stale: false }),
    )
    const page = await api.store.catalog()
    expect(page).toEqual({ items: [ENTRY], nextCursor: null, fetchedAt: NOW, stale: false })
    expect(page.items[0]!.id).toBe('app.infinia.notes')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/catalog')
    expect(requests[0]!.url.search).toBe('')
  })

  it('forwards the query and kind filters into the query string', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { items: [], nextCursor: null, fetchedAt: NOW, stale: true }),
    )
    const page = await api.store.catalog({ query: 'doc', kind: 'mcp' })
    expect(page.stale).toBe(true)
    expect(requests[0]!.url.search).toBe('?query=doc&kind=mcp')

    const paged = withApi(() =>
      jsonResponse(200, { items: [], nextCursor: null, fetchedAt: NOW, stale: false }),
    )
    await paged.api.store.catalog({ cursor: 'c1', limit: 20 })
    expect(paged.requests[0]!.url.searchParams.get('cursor')).toBe('c1')
    expect(paged.requests[0]!.url.searchParams.get('limit')).toBe('20')
  })

  it('reads a single catalog entry and encodes the package id', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, ENTRY))
    const entry = await api.store.entry('app.infinia.notes')
    expect(entry).toEqual(ENTRY)
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/packages/app.infinia.notes')

    await api.store.entry('weird/id')
    expect(requests[1]!.url.pathname).toBe('/api/v1/store/packages/weird%2Fid')
  })

  it('refreshes the catalog snapshot', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { fetchedAt: NOW, stale: false }))
    const refreshed = await api.store.refresh()
    expect(refreshed).toEqual({ fetchedAt: NOW, stale: false })
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/refresh')
  })

  it('installs without confirm: 202 preview', async () => {
    const { api, requests } = withApi(() => jsonResponse(202, PREVIEW))
    const outcome = await api.store.install('app.infinia.notes', '1.0.0')
    expect('entry' in outcome).toBe(true)
    expect(outcome).toEqual(PREVIEW)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe(
      '/api/v1/store/packages/app.infinia.notes/versions/1.0.0/install',
    )
    // No confirm means an empty body object: valid for a server that parses
    // the install body unconditionally.
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({})
  })

  it('installs with confirm: 201 installed record', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, RECORD))
    const outcome = await api.store.install('app.infinia.notes', '1.0.0', {
      confirm: true,
      enableServers: false,
    })
    expect(!('entry' in outcome)).toBe(true)
    expect(outcome).toEqual(RECORD)
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ confirm: true, enableServers: false })
  })

  it('uninstalls a package (204)', async () => {
    const { api, requests } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.store.uninstall('app.infinia.notes')).resolves.toBeUndefined()
    expect(requests[0]!.method).toBe('DELETE')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/packages/app.infinia.notes')
  })

  it('lists the installed packages', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { items: [RECORD], nextCursor: null }))
    const list = await api.store.installed()
    expect(list).toEqual({ items: [RECORD], nextCursor: null })
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/installed')
  })

  it('checks for updates', async () => {
    const update = {
      packageId: 'app.infinia.notes',
      name: 'Notes',
      installedVersion: '0.9.0',
      latestVersion: '1.0.0',
    }
    const { api, requests } = withApi(() => jsonResponse(200, { items: [update] }))
    const list = await api.store.check()
    expect(list).toEqual({ items: [update] })
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/check')
  })

  it('inspects a local package without confirm: 202 inspection', async () => {
    const { api, requests } = withApi(() => jsonResponse(202, INSPECTION))
    const outcome = await api.store.installLocal({ path: '/tmp/Notes-1.0.0.ipk' })
    expect('sha256' in outcome).toBe(true)
    expect(outcome).toEqual(INSPECTION)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/local')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ path: '/tmp/Notes-1.0.0.ipk' })
  })

  it('installs a local package with confirm: 201 installed record', async () => {
    const local = { ...RECORD, source: 'local', servers: [], skills: [] }
    const { api, requests } = withApi(() => jsonResponse(201, local))
    const outcome = await api.store.installLocal({
      path: '/tmp/Notes-1.0.0.ipk',
      confirm: true,
      enableServers: true,
    })
    expect(outcome).toEqual(local)
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      path: '/tmp/Notes-1.0.0.ipk',
      confirm: true,
      enableServers: true,
    })
  })

  it('reads and patches the shared store config', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, CONFIG))
    expect(await api.store.getConfig()).toEqual(CONFIG)
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/store/config')

    const opened = withApi(() => jsonResponse(200, { ...CONFIG, allowPrivate: true }))
    const patched = await opened.api.store.updateConfig({ allowPrivate: true })
    expect(patched.allowPrivate).toBe(true)
    expect(opened.requests[0]!.method).toBe('PATCH')
    expect(JSON.parse(opened.requests[0]!.bodyText!)).toEqual({ allowPrivate: true })
  })

  it('surfaces PACKAGE_INVALID with its details.reason (route table)', async () => {
    const { api } = withApi(() =>
      envelopeError(422, 'PACKAGE_INVALID', 'the package is not a valid .ipk', {
        reason: 'not-a-zip',
      }),
    )
    await expect(api.store.install('app.infinia.notes', '1.0.0', { confirm: true })).rejects.toMatchObject({
      status: 422,
      code: 'PACKAGE_INVALID',
      details: { reason: 'not-a-zip' },
    })
  })

  it('surfaces UPSTREAM_STORE_FAILED from the catalog', async () => {
    const { api } = withApi(() => envelopeError(502, 'UPSTREAM_STORE_FAILED', 'upstream unreachable'))
    await expect(api.store.catalog()).rejects.toMatchObject({
      status: 502,
      code: 'UPSTREAM_STORE_FAILED',
    })
  })
})
