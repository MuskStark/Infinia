import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'

/**
 * First-boot provider seed (provider-configuration card): an empty provider
 * store plus a complete `INFINIA_PROVIDER_TYPE`/`INFINIA_API_KEY`/`INFINIA_MODEL`
 * environment creates one provider record and sets `chat.defaultModelId`; a
 * seeded store or an unset environment never touches the environment again.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-provider-seed-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const SECRET = 'sk-seed-secret-9876'

function composeSeeded(env: Record<string, string>) {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n', ...env },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
  })
}

const SEED_ENV = {
  INFINIA_PROVIDER_TYPE: 'openai-compatible',
  INFINIA_API_KEY: SECRET,
  INFINIA_MODEL: 'gpt-4o',
  INFINIA_BASE_URL: 'https://proxy.example/v1',
}

describe('compose — provider seed', () => {
  it('seeds one provider and the default model on an empty data directory', async () => {
    const composed = composeSeeded(SEED_ENV)
    try {
      const outcome = await composed.providerSeed
      expect(outcome).toEqual({ seeded: true, providerId: 'p_1', modelId: 'gpt-4o' })
      const list = await composed.providers.list()
      expect(list.items).toEqual([
        {
          id: 'p_1',
          providerType: 'openai-compatible',
          name: 'Environment seed',
          baseUrl: 'https://proxy.example/v1',
          billingMode: 'free', // S-06 R29〔2026-12-26 补〕: views always carry the effective mode.
          hasApiKey: true,
          effectiveModels: {}, // R43〔2026-12-04 补〕: derived summary, empty without overrides.
          enabled: true, // R48〔2026-12-04 补〕: views always carry the fields.
          presetId: null,
          headerNames: [],
        },
      ])
      // R23: the key lives only in its private store slot, in no response.
      expect(JSON.stringify(list)).not.toContain(SECRET)
      // The seed's model enters the provider's model list directly (S-15
      // 〔2026-12-03 补〕) — the model menu works before any sync.
      const models = await composed.providers.models('p_1')
      expect(models.items.map((model) => model.id)).toEqual(['gpt-4o'])
      const settings = (await composed.store.get('settings/document')) as {
        chat?: { defaultModelId?: unknown }
      }
      expect(settings.chat?.defaultModelId).toBe('gpt-4o')
      // The forwarding port resolves the seeded default without any network.
      const resolved = await composed.providers.resolveChat(null)
      expect('modelId' in resolved && resolved.modelId).toBe('gpt-4o')
    } finally {
      composed.close()
    }
  })

  it('a seeded store is not seeded again, even with the environment still set', async () => {
    const dataDir = join(root, `data-${Math.random().toString(36).slice(2, 8)}`)
    const first = compose({ env: { INFINIA_TOKEN: 't0k3n', ...SEED_ENV }, dataDir })
    await first.providerSeed
    first.close()

    const second = compose({ env: { INFINIA_TOKEN: 't0k3n', ...SEED_ENV }, dataDir })
    try {
      const outcome = await second.providerSeed
      expect(outcome.seeded).toBe(false)
      expect(outcome.reason).toBe('provider configuration already exists')
      expect((await second.providers.list()).items).toHaveLength(1)
    } finally {
      second.close()
    }
  })

  it('without the seed environment nothing is created', async () => {
    const composed = composeSeeded({})
    try {
      const outcome = await composed.providerSeed
      expect(outcome).toEqual({ seeded: false, reason: 'INFINIA_PROVIDER_TYPE is not set' })
      expect((await composed.providers.list()).items).toEqual([])
    } finally {
      composed.close()
    }
  })

  it('GET /api/v1/setup/status flips to needsSetup=false once the seed completed', async () => {
    const unseeded = composeSeeded({})
    try {
      const before = await unseeded.app.inject({
        method: 'GET',
        url: '/api/v1/setup/status',
        headers: { authorization: 'Bearer t0k3n' },
      })
      expect(before.statusCode).toBe(200)
      expect(before.json()).toEqual({ needsSetup: true })
    } finally {
      unseeded.close()
    }

    const seeded = composeSeeded(SEED_ENV)
    try {
      await seeded.providerSeed
      const after = await seeded.app.inject({
        method: 'GET',
        url: '/api/v1/setup/status',
        headers: { authorization: 'Bearer t0k3n' },
      })
      expect(after.statusCode).toBe(200)
      expect(after.json()).toEqual({ needsSetup: false })
    } finally {
      seeded.close()
    }
  })
})
