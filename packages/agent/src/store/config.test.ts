import { FakeLogger, FakeStorePort, type StoreConfig } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { base64ToBytes, createStoreConfigSource, emptyStoreConfig, STORE_CONFIG_KEY } from './config.js'
import { StoreError } from './errors.js'

/**
 * The config source (specs/store R1, examples E7): persisted settings under
 * `store/config`, the settings → environment → defaults precedence, the
 * decoded trust table and the corrupt-key-as-unset behaviour.
 */

const ENV: StoreConfig = { url: 'https://env.example', storeKey: '', allowPrivate: false }

async function storeErrorOf(promise: Promise<unknown>): Promise<StoreError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError)
    return error as StoreError
  }
  throw new Error('expected the promise to reject with a StoreError')
}

function keyTextOf(publicKeyBytes: Uint8Array): string {
  return Buffer.from(publicKeyBytes).toString('base64')
}

describe('get / patch over `store/config`', () => {
  it('reads the empty configuration while nothing is stored', async () => {
    const source = createStoreConfigSource({ store: new FakeStorePort(), env: ENV, defaults: emptyStoreConfig(), logger: new FakeLogger() })
    await expect(source.get()).resolves.toEqual(emptyStoreConfig())
  })

  it('E7: rejects invalid url and storeKey patches with INVALID_BODY and keeps the config', async () => {
    const store = new FakeStorePort()
    const source = createStoreConfigSource({ store, env: ENV, defaults: emptyStoreConfig(), logger: new FakeLogger() })
    await source.patch({ url: 'https://kept.example' })

    const cases: Array<{ body: Record<string, unknown>; path: string }> = [
      { body: { url: '127.0.0.1:24180' }, path: 'url' },
      { body: { url: 'https://a.example/x' }, path: 'url' },
      { body: { storeKey: 'not json' }, path: 'storeKey' },
      { body: { storeKey: '{"k":"tooshort"}' }, path: 'storeKey' },
    ]
    for (const item of cases) {
      const error = await storeErrorOf(source.patch(item.body))
      expect(error.code).toBe('INVALID_BODY')
      expect(error.path).toBe(item.path)
    }
    await expect(source.get()).resolves.toEqual({ url: 'https://kept.example', storeKey: '', allowPrivate: false })
  })

  it('merges a patch over the stored fields and persists it', async () => {
    const store = new FakeStorePort()
    const source = createStoreConfigSource({ store, env: ENV, defaults: emptyStoreConfig(), logger: new FakeLogger() })
    await expect(source.patch({ url: 'https://store.example/' })).resolves.toEqual({
      url: 'https://store.example',
      storeKey: '',
      allowPrivate: false,
    })
    await expect(source.patch({ allowPrivate: true })).resolves.toEqual({
      url: 'https://store.example',
      storeKey: '',
      allowPrivate: true,
    })
    await expect(source.get()).resolves.toEqual({ url: 'https://store.example', storeKey: '', allowPrivate: true })
  })
})

describe('resolve (R1 precedence and trust table)', () => {
  it('layers settings over environment over defaults for url and storeKey', async () => {
    const store = new FakeStorePort()
    const signerKey = keyTextOf(new Uint8Array(32).fill(1))
    const defaults: StoreConfig = { url: 'https://default.example', storeKey: '', allowPrivate: false }
    const env: StoreConfig = { url: 'https://env.example', storeKey: `{"k_env":"${signerKey}"}`, allowPrivate: false }
    const source = createStoreConfigSource({ store, env, defaults, logger: new FakeLogger() })

    const unset = await source.resolve()
    expect(unset.url).toBe('https://env.example')
    expect(unset.configured).toBe(true)
    expect(Object.keys(unset.keys)).toEqual(['k_env'])

    await store.set(STORE_CONFIG_KEY, { url: 'https://user.example', storeKey: '', allowPrivate: false })
    const withUser = await source.resolve()
    expect(withUser.url).toBe('https://user.example')
    expect(Object.keys(withUser.keys)).toEqual(['k_env']) // an empty user storeKey falls through to the environment
  })

  it('falls back to the built-in defaults when settings and environment are empty', async () => {
    const defaults: StoreConfig = { url: 'https://official.example', storeKey: '', allowPrivate: false }
    const source = createStoreConfigSource({
      store: new FakeStorePort(),
      env: emptyStoreConfig(),
      defaults,
      logger: new FakeLogger(),
    })
    const resolved = await source.resolve()
    expect(resolved.url).toBe('https://official.example')
    expect(resolved.configured).toBe(true)
  })

  it('reports configured=false while every layer leaves the origin empty', async () => {
    const source = createStoreConfigSource({
      store: new FakeStorePort(),
      env: emptyStoreConfig(),
      defaults: emptyStoreConfig(),
      logger: new FakeLogger(),
    })
    const resolved = await source.resolve()
    expect(resolved.url).toBe('')
    expect(resolved.configured).toBe(false)
    expect(resolved.keys).toEqual({})
  })

  it('decodes 32-byte public keys and skips undecodable entries with a warn', async () => {
    const logger = new FakeLogger()
    const signerKey = keyTextOf(new Uint8Array(32).fill(7))
    const env: StoreConfig = {
      url: 'https://env.example',
      // The environment text is not schema-checked at the boundary, so a bad entry can arrive here.
      storeKey: `{"good":"${signerKey}","short":"abc"}`,
      allowPrivate: false,
    }
    const source = createStoreConfigSource({ store: new FakeStorePort(), env, defaults: emptyStoreConfig(), logger })
    const resolved = await source.resolve()
    expect(Object.keys(resolved.keys)).toEqual(['good'])
    const good = resolved.keys['good']
    expect(good).toEqual(new Uint8Array(32).fill(7))
    expect(good).toHaveLength(32)
    expect(logger.entries.some((record) => record.level === 'warn' && record.fields.keyId === 'short')).toBe(true)
  })

  it('treats a corrupt stored config as unset with a warn', async () => {
    const store = new FakeStorePort()
    const logger = new FakeLogger()
    const source = createStoreConfigSource({ store, env: ENV, defaults: emptyStoreConfig(), logger })
    await store.set(STORE_CONFIG_KEY, { url: 42, storeKey: '', allowPrivate: 'yes' })
    await expect(source.get()).resolves.toEqual(emptyStoreConfig())
    expect(logger.entries.some((record) => record.level === 'warn')).toBe(true)
  })
})

describe('base64ToBytes', () => {
  it('accepts standard and base64url text', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255])
    const standard = Buffer.from(bytes).toString('base64')
    const base64url = standard.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    expect(base64ToBytes(standard)).toEqual(bytes)
    expect(base64ToBytes(base64url)).toEqual(bytes)
  })
})
