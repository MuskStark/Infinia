import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { createApp } from './index.js'
import { injectHostBootstrap, strongEtagOf } from './static.js'

const root = mkdtempSync(join(tmpdir(), 'infinia-static-'))
const webDir = join(root, 'dist')
mkdirSync(join(webDir, 'assets'), { recursive: true })
// The document mirrors a Vite build with base '/': asset references are
// root-absolute, so a full-page load of a nested route resolves them against
// the host root (§9.4 walkthrough fix 1).
writeFileSync(
  join(webDir, 'index.html'),
  '<!doctype html><html><head><title>infinia</title>' +
    '<script type="module" src="/assets/x.js"></script></head><body>infinia</body></html>',
)
writeFileSync(join(webDir, 'assets', 'x.js'), 'console.log("x")\n')

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function buildApp(token = 't0k3n', dir = webDir): ReturnType<typeof createApp> {
  return createApp({
    token,
    replay: async () => [],
    subscribe: () => () => {},
    staticDir: dir,
  })
}

/** A second bundle whose index.html has no `<head>`, for the prepend branch. */
const altRoot = mkdtempSync(join(tmpdir(), 'infinia-static-alt-'))
const altDir = join(altRoot, 'dist')
mkdirSync(altDir, { recursive: true })
writeFileSync(join(altDir, 'index.html'), '<!doctype html><html><body>alt</body></html>')

afterAll(() => {
  rmSync(altRoot, { recursive: true, force: true })
})

const BOOTSTRAP = '<script>window.__INFINIA__={"baseUrl":"","token":"t0k3n"}</script>'

describe('static hosting with SPA fallback', () => {
  it('serves index.html at the root', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/html')
    expect(res.payload).toContain('infinia')
  })

  it('serves HTML without the host token when hostTokenInHtml is false (remote bind)', async () => {
    // 〔2026-12-13 补 · 代码审查〕: an unauthenticated page must never carry
    // the bearer token on a non-loopback bind.
    const app = createApp({
      token: 's3cr3t',
      replay: async () => [],
      subscribe: () => () => {},
      staticDir: webDir,
      hostTokenInHtml: false,
    })
    const rootDoc = await app.inject({ method: 'GET', url: '/' })
    expect(rootDoc.statusCode).toBe(200)
    expect(rootDoc.payload).not.toContain('s3cr3t')
    expect(rootDoc.payload).not.toContain('window.__INFINIA__')
    expect(rootDoc.payload).toContain('src="/assets/x.js"')
    const nested = await app.inject({ method: 'GET', url: '/sessions/s_1/page' })
    expect(nested.statusCode).toBe(200)
    expect(nested.payload).not.toContain('__INFINIA__')
    // The API still needs the token.
    const api = await app.inject({ method: 'GET', url: '/api/v1/sessions' })
    expect(api.statusCode).toBe(401)
  })

  it('serves nested asset files by path', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/assets/x.js' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('javascript')
    expect(res.payload).toBe('console.log("x")\n')
  })

  it('falls back to index.html for unknown non-API GET paths', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/sessions/s_1/some/spa/route' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/html')
    expect(res.payload).toContain('infinia')
  })

  it('serves a nested-route full page whose asset references stay root-absolute', async () => {
    // §9.4 walkthrough fix 1 (deep links): the document is served verbatim,
    // so its `/assets/…` references resolve against the host root — never
    // against the route directory, where the SPA fallback would answer with
    // HTML and the module would refuse to load.
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/workflows/w_1' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/html')
    expect(res.payload).toContain('src="/assets/x.js"')
    expect(res.payload).toContain(`${BOOTSTRAP}</head>`)
  })

  it('answers missing asset paths with 404 instead of the SPA fallback', async () => {
    // §9.4 walkthrough fix 1: a path with a file extension is an asset, and a
    // missing asset must 404 — falling back to HTML here is what turned stale
    // bundles into "module refuses to load" white screens.
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/assets/nope.js' })
    expect(res.statusCode).toBe(404)
    expect(res.headers['content-type']).toContain('application/json')
    expect(res.json().error.code).toBe('ROUTE_NOT_FOUND')
    expect(res.payload).not.toContain('<!doctype html>')
  })

  it('serves files created after boot — the disk is the source of truth', async () => {
    // §9.4 walkthrough fix 2: a rebuilt web bundle changes hashed asset names;
    // the host must pick up files that appear after it booted, without a
    // restart.
    const app = buildApp()
    await app.inject({ method: 'GET', url: '/assets/x.js' })
    writeFileSync(join(webDir, 'assets', 'late.js'), 'console.log("late")\n')
    const res = await app.inject({ method: 'GET', url: '/assets/late.js' })
    expect(res.statusCode).toBe(200)
    expect(res.payload).toBe('console.log("late")\n')
  })

  it('answers unknown /api/v1 paths with the error envelope, not the SPA', async () => {
    const app = buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/missing',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('ROUTE_NOT_FOUND')
  })

  it('keeps API routes routed ahead of the SPA fallback', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json().status).toBe('ok')
  })
})

describe('host bootstrap injection (window.__INFINIA__)', () => {
  it('injects the token into <head> of the root document', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/' })
    expect(res.payload).toContain(`${BOOTSTRAP}</head>`)
    expect(res.payload.indexOf(BOOTSTRAP)).toBeLessThan(res.payload.indexOf('<body>'))
  })

  it('injects into the SPA fallback document as well', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/sessions/s_1/some/spa/route' })
    expect(res.payload).toContain(`${BOOTSTRAP}</head>`)
  })

  it('leaves /api/* responses untouched', async () => {
    const app = buildApp()
    const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(health.payload).not.toContain('window.__INFINIA__')
    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/missing',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(missing.payload).not.toContain('window.__INFINIA__')
  })

  it('leaves non-HTML assets untouched', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/assets/x.js' })
    expect(res.payload).not.toContain('window.__INFINIA__')
  })

  it('escapes a token that tries to break out of the inline script', async () => {
    const app = buildApp('</script><script>alert(1)</script>')
    const res = await app.inject({ method: 'GET', url: '/' })
    expect(res.payload).not.toContain('<script>alert(1)')
    expect(res.payload).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)')
  })

  it('prepends the bootstrap when the document has no <head>', async () => {
    const app = buildApp('t0k3n', altDir)
    const res = await app.inject({ method: 'GET', url: '/' })
    expect(res.statusCode).toBe(200)
    expect(res.payload.startsWith(`${BOOTSTRAP}<!doctype html>`)).toBe(true)
    expect(res.payload).toContain('alt')
  })

  it('injectHostBootstrap escapes the JSON-significant characters', () => {
    const injected = injectHostBootstrap('<html><head></head></html>', 'a"b\\c<d>&e')
    expect(injected).toContain(
      'window.__INFINIA__={"baseUrl":"","token":"a\\"b\\\\c\\u003cd\\u003e\\u0026e"}',
    )
  })
})

/** A fixture dir whose index.html the tests rewrite (same size, new bytes). */
const etagRoot = mkdtempSync(join(tmpdir(), 'infinia-static-etag-'))
const etagDir = join(etagRoot, 'dist')
mkdirSync(join(etagDir, 'assets'), { recursive: true })
const DOC_V1 = '<!doctype html><html><head><title>v1</title></head><body>v1</body></html>'
const DOC_V2 = '<!doctype html><html><head><title>v2</title></head><body>v2</body></html>'
writeFileSync(join(etagDir, 'index.html'), DOC_V1)
writeFileSync(join(etagDir, 'assets', 'x.js'), 'console.log("x")\n')

afterAll(() => {
  rmSync(etagRoot, { recursive: true, force: true })
})

describe('content ETags (specs/http R47)', () => {
  it('strongEtagOf hashes the bytes: equal sizes, different bytes, different etags', () => {
    const a = strongEtagOf(DOC_V1)
    expect(a).toBe(strongEtagOf(DOC_V1))
    expect(a).not.toBe(strongEtagOf(DOC_V2))
    expect(a).toMatch(/^"[0-9a-f]{64}"$/)
  })

  it('serves documents and assets with the strong ETag of their file bytes', async () => {
    const app = buildApp('t0k3n', etagDir)
    const doc = await app.inject({ method: 'GET', url: '/' })
    expect(doc.statusCode).toBe(200)
    expect(doc.headers.etag).toBe(strongEtagOf(readFileSync(join(etagDir, 'index.html'))))
    const asset = await app.inject({ method: 'GET', url: '/assets/x.js' })
    expect(asset.statusCode).toBe(200)
    expect(asset.headers.etag).toBe(strongEtagOf(readFileSync(join(etagDir, 'assets', 'x.js'))))
  })

  it('answers a matching If-None-Match with 304', async () => {
    const app = buildApp('t0k3n', etagDir)
    const first = await app.inject({ method: 'GET', url: '/' })
    const etag = first.headers.etag
    expect(typeof etag).toBe('string')
    const second = await app.inject({ method: 'GET', url: '/', headers: { 'if-none-match': etag } })
    expect(second.statusCode).toBe(304)
    expect(second.headers.etag).toBe(etag)
    expect(second.payload).toBe('')
  })

  it('never revalidates a rebuilt bundle of equal size and mtime: new bytes, 200', async () => {
    // The bug this fixes: the old weak ETag was size(+mtime)-based, so an
    // index.html rebuilt to the same size within the same mtime tick (or
    // written with a preserved timestamp) revalidated 304 and pinned a stale
    // bundle in open tabs. Content hashing makes the validator move with the
    // bytes: the rewrite below restores the ORIGINAL mtime on purpose.
    const app = buildApp('t0k3n', etagDir)
    const stale = (await app.inject({ method: 'GET', url: '/' })).headers.etag
    const before = statSync(join(etagDir, 'index.html'))
    writeFileSync(join(etagDir, 'index.html'), DOC_V2)
    utimesSync(join(etagDir, 'index.html'), before.atime, before.mtime)
    try {
      const res = await app.inject({ method: 'GET', url: '/', headers: { 'if-none-match': stale } })
      expect(res.statusCode).toBe(200)
      expect(res.payload).toContain('v2')
      expect(res.headers.etag).not.toBe(stale)
    } finally {
      writeFileSync(join(etagDir, 'index.html'), DOC_V1)
    }
  })
})
