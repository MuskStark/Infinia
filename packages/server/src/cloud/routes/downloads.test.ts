/// <reference types="node" />

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { cloudHarness, type CloudHarness } from './helpers.js'

/**
 * The release-asset downloads (specs/website R32, 〔2026-12-13 补 · 对外服务〕,
 * examples E21–E23): the mirrored release assets under
 * `<dataDir>/downloads/<version>/<file>` are served with the attachment and
 * immutable-cache headers, and every non-flat, non-regular or out-of-root
 * path reads as the `ROUTE_NOT_FOUND` envelope — never as bytes, HTML or a
 * directory listing. The harness hosts the website bundle too, so the
 * fallback behaviour is the production one.
 */

/** Distinctive bytes standing in for a `.dmg` (any content would do). */
const DMG_BYTES = Buffer.from([0x78, 0x01, 0xd2, 0xcf, 0x5d, 0xd0, 0x27, 0x49])
const VERSION_DIR = '5.0.0'
const DMG_NAME = 'Infinia-5.0.0-arm64.dmg'

let downloadsRoot: string
let harness: CloudHarness

beforeEach(() => {
  // The download root with one version's assets, and the hosted site bundle
  // (one document) beside it — the cloud serves both from the same origin.
  downloadsRoot = mkdtempSync(join(tmpdir(), 'infinia-downloads-'))
  const siteDir = join(downloadsRoot, 'site')
  mkdirSync(siteDir, { recursive: true })
  writeFileSync(join(siteDir, 'index.html'), '<html><body>site</body></html>')
  mkdirSync(join(downloadsRoot, VERSION_DIR), { recursive: true })
  writeFileSync(join(downloadsRoot, VERSION_DIR, DMG_NAME), DMG_BYTES)
  writeFileSync(join(downloadsRoot, VERSION_DIR, 'latest-mac.yml'), 'version: 5.0.0\n')
  writeFileSync(join(downloadsRoot, VERSION_DIR, '.secret'), 'hidden')
  // A symlink pointing outside the download root: a real file, wrong place.
  symlinkSync(join(siteDir, 'index.html'), join(downloadsRoot, VERSION_DIR, 'evil.dmg'))
  harness = cloudHarness({ mailConfigured: false, downloadsDir: downloadsRoot, staticDir: siteDir })
})

afterEach(() => {
  harness.close()
  rmSync(downloadsRoot, { recursive: true, force: true })
})

describe('E21 serving a mirrored release asset (R32)', () => {
  it('streams the .dmg with the attachment, type and immutable-cache headers', async () => {
    const response = await harness.app.inject(`/downloads/${VERSION_DIR}/${DMG_NAME}`)
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/x-apple-diskimage')
    expect(response.headers['content-disposition']).toBe(`attachment; filename="${DMG_NAME}"`)
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(response.rawPayload.equals(DMG_BYTES)).toBe(true)
  })

  it('serves the .yml update feed as text with the same attachment headers', async () => {
    const response = await harness.app.inject(`/downloads/${VERSION_DIR}/latest-mac.yml`)
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(response.headers['content-disposition']).toBe('attachment; filename="latest-mac.yml"')
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(response.body).toBe('version: 5.0.0\n')
  })
})

describe('E22 refusing non-flat, non-regular and missing paths (R32)', () => {
  it('answers the ROUTE_NOT_FOUND envelope for every refused shape', async () => {
    const urls = [
      `/downloads/${VERSION_DIR}/missing.dmg`,
      `/downloads/${VERSION_DIR}/a%2Fb.dmg`, // encoded separator in the file name
      '/downloads/..%2Fcloud%2Fkeys/store-ed25519.json', // encoded traversal in the version
      `/downloads/${VERSION_DIR}/.secret`, // hidden name
      `/downloads/${VERSION_DIR}/evil.dmg`, // symlink out of the root
    ]
    for (const url of urls) {
      const response = await harness.app.inject({ method: 'GET', url })
      expect(response.statusCode, url).toBe(404)
      expect(response.json().error.code, url).toBe('ROUTE_NOT_FOUND')
    }
    // The symlinked target's bytes never appear anywhere.
    for (const url of urls) {
      expect((await harness.app.inject({ method: 'GET', url })).body).not.toContain('site')
    }
  })

  it('never hands out bytes for a dot-dot that URL normalisation rewrites away', async () => {
    // Clients normalise `%2E%2E` to the parent segment, so the request lands
    // outside the download root entirely — the answer is the envelope for the
    // rewritten path, and never the file it tried to reach.
    const response = await harness.app.inject('/downloads/%2E%2E/Infinia-5.0.0-arm64.dmg')
    expect(response.statusCode).toBe(404)
    expect(response.rawPayload.equals(DMG_BYTES)).toBe(false)
  })

  it('answers HEAD through the same route with headers only (no bytes)', async () => {
    const response = await harness.app.inject({ method: 'HEAD', url: `/downloads/${VERSION_DIR}/${DMG_NAME}` })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-disposition']).toBe(`attachment; filename="${DMG_NAME}"`)
    expect(response.rawPayload.byteLength).toBe(0)
  })
})

describe('E23 no directory listing (R32)', () => {
  it('does not list a version directory and refuses subdirectory paths', async () => {
    const versionOnly = await harness.app.inject(`/downloads/${VERSION_DIR}`)
    expect(versionOnly.body).not.toContain(DMG_NAME)
    expect([404]).toContain(versionOnly.statusCode)

    const normalised = await harness.app.inject(`/downloads/${VERSION_DIR}/%2E%2E`)
    expect(normalised.body).not.toContain(DMG_NAME)

    const nested = await harness.app.inject(`/downloads/${VERSION_DIR}/sub/${DMG_NAME}`)
    expect(nested.statusCode).toBe(404)
    expect(nested.json().error.code).toBe('ROUTE_NOT_FOUND')
    expect(nested.rawPayload.equals(DMG_BYTES)).toBe(false)
  })
})

describe('resumable downloads and the update feed', () => {
  it('answers a single byte range with 206 and exactly those bytes', async () => {
    const response = await harness.app.inject({
      url: `/downloads/${VERSION_DIR}/${DMG_NAME}`,
      headers: { range: `bytes=1-${String(DMG_BYTES.length - 2)}` },
    })
    expect(response.statusCode).toBe(206)
    expect(response.headers['content-range']).toBe(`bytes 1-${String(DMG_BYTES.length - 2)}/${String(DMG_BYTES.length)}`)
    expect(response.headers['content-length']).toBe(String(DMG_BYTES.length - 2))
    expect(response.rawPayload.equals(DMG_BYTES.subarray(1, DMG_BYTES.length - 1))).toBe(true)
  })

  it('answers a past-the-end range with 416 and leaves a full request untouched', async () => {
    const refused = await harness.app.inject({ url: `/downloads/${VERSION_DIR}/${DMG_NAME}`, headers: { range: 'bytes=99999999-' } })
    expect(refused.statusCode).toBe(416)
    const full = await harness.app.inject(`/downloads/${VERSION_DIR}/${DMG_NAME}`)
    expect(full.statusCode).toBe(200)
    expect(full.headers['content-length']).toBe(String(DMG_BYTES.length))
  })

  it('serves the offered release’s update feed, and 404 while there is none', async () => {
    // Without an offered release there is no feed to name.
    expect((await harness.app.inject('/updates/releases.json')).statusCode).toBe(404)
    const offered = cloudHarness({ mailConfigured: false, downloadsDir: downloadsRoot, releaseVersion: VERSION_DIR })
    const feed = JSON.stringify({ currentRelease: '1.0.0', releases: [] })
    writeFileSync(join(downloadsRoot, VERSION_DIR, 'releases.json'), feed)
    const response = await offered.app.inject('/updates/releases.json')
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toContain('application/json')
    expect(response.body).toBe(feed)
    await offered.close()
  })
})
