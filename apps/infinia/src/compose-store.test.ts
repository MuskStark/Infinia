import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSqliteStore } from '@infinia/v2-adapters'
import type { SqliteStore } from '@infinia/v2-adapters'
import { FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import { createSystemClock } from './ports/clock.js'
import { OFFICIAL_CLOUD_URL, OFFICIAL_STORE_KEY } from './compose/cloud-defaults.js'
import { composeStore, resolveCloudConfig } from './compose/store.js'

/**
 * Store wiring (card R10.19, specs/store S-12 R1): the R1 source precedence
 * (settings → environment → built-in defaults) as the pure
 * `resolveCloudConfig`, the composed config source over a data directory and
 * the store routes through the real composition root. No network access: the
 * only reachable-target case points at a refused loopback port.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-store-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Distinct valid trust-table entries: the config fields carry the JSON text `{"<keyId>":"<base64>"}`. */
const KEY_A = JSON.stringify({ official: randomBytes(32).toString('base64') })
const KEY_B = JSON.stringify({ official: randomBytes(32).toString('base64') })
const KEY_DEFAULT = JSON.stringify({ official: randomBytes(32).toString('base64') })

describe('resolveCloudConfig — R1 precedence (specs/store R1)', () => {
  it('settings beat the environment and the built-in defaults', () => {
    const resolved = resolveCloudConfig({
      saved: { url: 'https://saved.example', storeKey: KEY_A, allowPrivate: false },
      env: {
        INFINIA_CLOUD_URL: 'http://127.0.0.1:24180',
        INFINIA_CLOUD_STORE_KEY: KEY_B,
        INFINIA_CLOUD_ALLOW_PRIVATE: '1',
      },
      defaults: { url: 'https://official.example', storeKey: KEY_DEFAULT, allowPrivate: false },
      logger: new FakeLogger(),
    })
    expect(resolved).toEqual({ url: 'https://saved.example', storeKey: KEY_A, allowPrivate: true })
  })

  it('the environment beats the built-in defaults', () => {
    const resolved = resolveCloudConfig({
      saved: { url: '', storeKey: '', allowPrivate: false },
      env: { INFINIA_CLOUD_URL: 'http://127.0.0.1:24180', INFINIA_CLOUD_STORE_KEY: KEY_B },
      defaults: { url: 'https://official.example', storeKey: KEY_DEFAULT, allowPrivate: false },
      logger: new FakeLogger(),
    })
    expect(resolved).toEqual({ url: 'http://127.0.0.1:24180', storeKey: KEY_B, allowPrivate: false })
  })

  it('everything unset resolves to the built-in official defaults', () => {
    const logger = new FakeLogger()
    const resolved = resolveCloudConfig({
      saved: { url: '', storeKey: '', allowPrivate: false },
      env: {},
      defaults: { url: OFFICIAL_CLOUD_URL, storeKey: OFFICIAL_STORE_KEY, allowPrivate: false },
      logger,
    })
    expect(resolved).toEqual({ url: 'https://www.infinia.fyi', storeKey: OFFICIAL_STORE_KEY, allowPrivate: false })
    expect(logger.entries.some((record) => record.level === 'warn')).toBe(false)
  })

  it.each([
    ['1', true],
    ['true', false],
    ['0', false],
    ['', false],
    [undefined, false],
  ])('INFINIA_CLOUD_ALLOW_PRIVATE=%s is the only enabling value', (raw, expected) => {
    const resolved = resolveCloudConfig({
      saved: { url: '', storeKey: '', allowPrivate: false },
      env: raw === undefined ? {} : { INFINIA_CLOUD_ALLOW_PRIVATE: raw },
      defaults: { url: '', storeKey: '', allowPrivate: false },
      logger: new FakeLogger(),
    })
    expect(resolved.allowPrivate).toBe(expected)
  })

  it.each([
    ['not json', 'not JSON'],
    ['{"k":"tooshort"}', 'not a 32-byte key'],
    ['[]', 'not an object'],
  ])('an invalid INFINIA_CLOUD_STORE_KEY (%s) falls back to the default with a warning', (raw, label) => {
    const logger = new FakeLogger()
    const resolved = resolveCloudConfig({
      saved: { url: '', storeKey: '', allowPrivate: false },
      env: { INFINIA_CLOUD_STORE_KEY: raw },
      defaults: { url: '', storeKey: KEY_DEFAULT, allowPrivate: false },
      logger,
    })
    expect(resolved.storeKey).toBe(KEY_DEFAULT)
    expect(logger.entries.filter((record) => record.level === 'warn' && record.message.includes('INFINIA_CLOUD_STORE_KEY'))).toHaveLength(1)
  })

  it('a settings key wins without even reading the environment key', () => {
    const logger = new FakeLogger()
    const resolved = resolveCloudConfig({
      saved: { url: '', storeKey: KEY_A, allowPrivate: false },
      env: { INFINIA_CLOUD_STORE_KEY: 'not json' },
      defaults: { url: '', storeKey: '', allowPrivate: false },
      logger,
    })
    expect(resolved.storeKey).toBe(KEY_A)
    expect(logger.entries.some((record) => record.level === 'warn')).toBe(false)
  })
})

describe('composeStore — the config source and the catalog over one data directory', () => {
  it('resolves the built-in official defaults when nothing overrides them', async () => {
    const wired = composeStore({ store: new FakeStorePort(), clock: createSystemClock(), logger: new FakeLogger(), env: {}, installer: fakeInstaller() })
    const resolved = await wired.config.resolve()
    expect(resolved.configured).toBe(true)
    // The resolved shape exposes the parsed trust table (`keys`), not the raw JSON.
    expect(resolved.url).toBe('https://www.infinia.fyi')
    expect(resolved.allowPrivate).toBe(false)
  })

  it('reads the untouched stored configuration on a fresh store', async () => {
    const wired = composeStore({ store: new FakeStorePort(), clock: createSystemClock(), logger: new FakeLogger(), env: {}, installer: fakeInstaller() })
    await expect(wired.config.get()).resolves.toEqual({ url: '', storeKey: '', allowPrivate: false })
  })

  it('the environment layer reaches resolve() and a saved setting still wins (R1)', async () => {
    const wired = composeStore({
      store: new FakeStorePort(),
      clock: createSystemClock(),
      logger: new FakeLogger(),
      env: { INFINIA_CLOUD_URL: 'http://127.0.0.1:24180', INFINIA_CLOUD_STORE_KEY: KEY_B, INFINIA_CLOUD_ALLOW_PRIVATE: '1' },
      installer: fakeInstaller(),
    })
    const fromEnv = await wired.config.resolve()
    expect(fromEnv).toMatchObject({ url: 'http://127.0.0.1:24180', allowPrivate: true, configured: true })
    expect(Object.keys(fromEnv.keys)).toHaveLength(1)

    await wired.config.patch({ url: 'https://saved.example' })
    const saved = await wired.config.resolve()
    expect(saved.url).toBe('https://saved.example')
    expect(saved.allowPrivate).toBe(true) // the environment flag survives the settings patch
  })

  it('with no built-in defaults (an unconfigured origin) refuses catalog reads with the account-domain code', async () => {
    const wired = composeStore({ defaults: { url: '', storeKey: '', allowPrivate: false }, store: new FakeStorePort(), clock: createSystemClock(), logger: new FakeLogger(), env: {}, installer: fakeInstaller() })
    await expect(wired.catalog.ensureFresh()).rejects.toMatchObject({ code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED' })
    await expect(wired.catalog.forceFetch()).rejects.toMatchObject({ code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED' })
  })

  it('a configured but unreachable origin fails as an upstream one instead', async () => {
    const wired = composeStore({
      store: new FakeStorePort(),
      clock: createSystemClock(),
      logger: new FakeLogger(),
      env: { INFINIA_CLOUD_URL: 'http://127.0.0.1:1', INFINIA_CLOUD_ALLOW_PRIVATE: '1' },
      installer: fakeInstaller(),
    })
    await expect(wired.catalog.forceFetch()).rejects.toMatchObject({ code: 'UPSTREAM_STORE_FAILED' })
  })

  it('a patched allowPrivate persists in the data directory and a recomposed store reads it back', async () => {
    const dir = join(root, `persist-${Math.random().toString(36).slice(2, 8)}`)
    const first = openStore(dir)
    try {
      const wired = composeStore({ store: first, clock: createSystemClock(), logger: new FakeLogger(), env: {}, installer: fakeInstaller() })
      const patched = await wired.config.patch({ allowPrivate: true })
      expect(patched).toEqual({ url: '', storeKey: '', allowPrivate: true })
    } finally {
      first.close()
    }
    const second = openStore(dir)
    try {
      const recomposed = composeStore({ store: second, clock: createSystemClock(), logger: new FakeLogger(), env: {}, installer: fakeInstaller() })
      await expect(recomposed.config.get()).resolves.toEqual({ url: '', storeKey: '', allowPrivate: true })
      await expect(recomposed.config.resolve()).resolves.toMatchObject({ allowPrivate: true })
    } finally {
      second.close()
    }
  })
})

describe('compose — the store routes through the real composition root', () => {
  it('serves the config pair and refuses the catalog while the cloud is unconfigured', async () => {
    const composed = compose({ cloudDefaults: { url: '', storeKey: '', allowPrivate: false }, env: { INFINIA_TOKEN: 't0k3n' }, dataDir: join(root, `app-${Math.random().toString(36).slice(2, 8)}`) })
    try {
      const auth = { authorization: `Bearer ${composed.token}` }
      const config = await composed.app.inject({ method: 'GET', url: '/api/v1/store/config', headers: auth })
      expect(config.statusCode).toBe(200)
      expect(config.json()).toEqual({ url: '', storeKey: '', allowPrivate: false })

      const catalog = await composed.app.inject({ method: 'GET', url: '/api/v1/store/catalog', headers: auth })
      expect(catalog.statusCode).toBe(422)
      expect(catalog.json().error.code).toBe('UNPROCESSABLE_CLOUD_UNCONFIGURED')

      const refresh = await composed.app.inject({ method: 'POST', url: '/api/v1/store/refresh', headers: auth })
      expect(refresh.statusCode).toBe(422)
      expect(refresh.json().error.code).toBe('UNPROCESSABLE_CLOUD_UNCONFIGURED')

      const patched = await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/store/config',
        headers: auth,
        payload: { allowPrivate: true },
      })
      expect(patched.statusCode).toBe(200)
      expect(patched.json().allowPrivate).toBe(true)
      const reread = await composed.app.inject({ method: 'GET', url: '/api/v1/store/config', headers: auth })
      expect(reread.json()).toEqual({ url: '', storeKey: '', allowPrivate: true })
    } finally {
      composed.close()
    }
  })

  it('an unauthenticated store request stays 401 like every other local route', async () => {
    const composed = compose({ env: { INFINIA_TOKEN: 't0k3n' }, dataDir: join(root, `auth-${Math.random().toString(36).slice(2, 8)}`) })
    try {
      const res = await composed.app.inject({ method: 'GET', url: '/api/v1/store/config' })
      expect(res.statusCode).toBe(401)
    } finally {
      composed.close()
    }
  })
})

/** Minimal `InstallerLike` stand-in: the store wiring never installs here. */
function fakeInstaller(): { install: () => Promise<never>; uninstall: () => Promise<void>; installed: () => Promise<never[]> } {
  return { install: async () => { throw new Error('not used in this test') }, uninstall: async () => undefined, installed: async () => [] }
}

function openStore(dir: string): SqliteStore {
  return createSqliteStore(join(dir, 'infinia.sqlite'))
}
