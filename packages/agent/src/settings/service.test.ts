import { describe, expect, it } from 'vitest'

import { extensionGroup } from '@infinia/v2-protocol'
import type { UpdateSettingsBody } from '@infinia/v2-protocol'

import { DEFAULT_CONTEXT_SETTINGS, FakeStorePort, JsonValueSchema } from '@infinia/v2-protocol'

import { DEFAULT_FONT_SIZE, SETTINGS_STORE_KEY, SettingsError, SettingsService, defaultPersisted } from './service.js'

/** S-14 examples E1–E9: defaults, merge semantics and the two error codes. */

function world(store = new FakeStorePort(), system = { dataDir: '/data', version: '1.0.0' }): {
  service: SettingsService
  store: FakeStorePort
} {
  return { service: new SettingsService({ store, system }), store }
}

async function seedClient(store: FakeStorePort, client: Record<string, unknown>): Promise<void> {
  const base = defaultPersisted()
  await store.set(SETTINGS_STORE_KEY, JsonValueSchema.parse({ ...base, client }))
}

describe('SettingsService.get', () => {
  it('E1: a fresh data directory returns the default document and writes it back', async () => {
    const { service, store } = world()
    expect(await service.get()).toEqual({
      appearance: { theme: 'system', language: 'zh', fontSize: DEFAULT_FONT_SIZE },
      chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
      client: {},
      memory: { autoExtract: true, autoExtractScope: 'project' },
      // specs/projects R9 (card P1): the new group defaults like `memory` did.
      projects: { lastProjectId: null },
      budget: { windowMs: 86_400_000, maxTokens: null, maxRequests: null },
      context: DEFAULT_CONTEXT_SETTINGS,
      system: { dataDir: '/data', version: '1.0.0' },
    })
    expect(await store.get(SETTINGS_STORE_KEY)).not.toBeNull()
  })

  it('R33: the budget group deep-merges and a document without it reads as unlimited', async () => {
    const { service } = world()
    const patched = await service.patch({ budget: { maxTokens: 5000 } })
    expect(patched.budget).toEqual({ windowMs: 86_400_000, maxTokens: 5000, maxRequests: null })
    const next = await service.patch({ budget: { maxRequests: 40, maxTokens: null } })
    expect(next.budget).toEqual({ windowMs: 86_400_000, maxTokens: null, maxRequests: 40 })
    expect((await service.get()).budget).toEqual(next.budget)
    await expect(service.patch({ budget: { maxTokens: 'many' } })).rejects.toMatchObject({ code: 'INVALID_BODY' })
  })

  it('R35: the context group deep-merges, defaults a pre-R35 document and validates ranges', async () => {
    const { service, store } = world()
    // Deep merge: a partial patch keeps the untouched fields.
    const patched = await service.patch({ context: { maxMessages: 12, compressThreshold: 60 } })
    expect(patched.context).toEqual({ ...DEFAULT_CONTEXT_SETTINGS, maxMessages: 12, compressThreshold: 60 })
    // `null` replaces (unlimited / follow current model), like the other groups.
    const cleared = await service.patch({ context: { maxMessages: null, compressModel: 'cheap-x' } })
    expect(cleared.context).toEqual({ ...DEFAULT_CONTEXT_SETTINGS, maxMessages: null, compressThreshold: 60, compressModel: 'cheap-x' })
    expect((await service.get()).context).toEqual(cleared.context)
    // Out of range → INVALID_BODY with the dotted path; the document is unchanged.
    await expect(service.patch({ context: { compressThreshold: 15 } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'context.compressThreshold',
    })
    await expect(service.patch({ context: { truncateThreshold: 100 } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'context.truncateThreshold',
    })
    await expect(service.patch({ context: { maxMessages: 0 } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'context.maxMessages',
    })
    // A pre-R35 stored document reads with the defaults; the next patch writes it back.
    const legacy = defaultPersisted()
    delete (legacy as { context?: unknown }).context
    await store.set(SETTINGS_STORE_KEY, JsonValueSchema.parse(legacy))
    expect(await service.get()).toMatchObject({ context: DEFAULT_CONTEXT_SETTINGS })
    await service.patch({ appearance: { theme: 'dark' } })
    const stored = (await store.get(SETTINGS_STORE_KEY)) as Record<string, Record<string, unknown>>
    expect(stored.context).toEqual(DEFAULT_CONTEXT_SETTINGS)
  })

  it('E36b: a feature-owned group is stored, returned and replaced whole by a PATCH', async () => {
    const { service, store } = world()
    await service.patch({ 'ext.shortcuts': { newSession: 'Mod+Alt+N' } } as UpdateSettingsBody)
    expect(extensionGroup(await service.get(), 'ext.shortcuts')).toEqual({
      newSession: 'Mod+Alt+N',
    })
    // A named-group PATCH leaves the extension group alone.
    await service.patch({ chat: { defaultSandbox: 'read-only' } })
    const document = await service.get()
    expect(extensionGroup(document, 'ext.shortcuts')).toEqual({ newSession: 'Mod+Alt+N' })
    expect(document.chat.defaultSandbox).toBe('read-only')
    // A PATCH replaces the group whole — the caller sends the merged group.
    await service.patch({ 'ext.shortcuts': { newSession: 'Mod+N', settings: 'Mod+,' } } as UpdateSettingsBody)
    expect(extensionGroup(await service.get(), 'ext.shortcuts')).toEqual({ newSession: 'Mod+N', settings: 'Mod+,' })
    expect(await store.get(SETTINGS_STORE_KEY)).toMatchObject({ 'ext.shortcuts': { newSession: 'Mod+N' } })
    for (const bad of [{ 'ext.desktop': 'on' }, { 'ext.desktop': ['on'] }, { 'ext.desktop': null }]) {
      await expect(service.patch(bad as unknown as UpdateSettingsBody)).rejects.toMatchObject({ code: 'INVALID_BODY' })
    }
    // `system` stays read-only, and a refused PATCH changes nothing.
    await expect(service.patch({ system: { dataDir: '/x' } } as UpdateSettingsBody)).rejects.toMatchObject({ code: 'INVALID_KEY' })
    expect(await store.get(SETTINGS_STORE_KEY)).toEqual({
      ...defaultPersisted(),
      chat: { ...defaultPersisted().chat, defaultSandbox: 'read-only' },
      'ext.shortcuts': { newSession: 'Mod+N', settings: 'Mod+,' } })
  })

  it('E1b: systemInfo returns the constructor-supplied runtime values', async () => {
    const { service } = world()
    expect(service.systemInfo()).toEqual({ dataDir: '/data', version: '1.0.0' })
  })

  it('returns the persisted document once patched', async () => {
    const { service } = world()
    await service.patch({ appearance: { theme: 'dark' } })
    expect((await service.get()).appearance).toEqual({ theme: 'dark', language: 'zh', fontSize: DEFAULT_FONT_SIZE })
  })
})

describe('SettingsService.patch', () => {
  it('E2: deep-merges appearance per field', async () => {
    const { service } = world()
    const next = await service.patch({ appearance: { theme: 'dark' } })
    expect(next.appearance).toEqual({ theme: 'dark', language: 'zh', fontSize: DEFAULT_FONT_SIZE })
    expect(next.chat.defaultModelId).toBeNull()
  })

  it('E3: replaces the client group wholesale', async () => {
    const { service, store } = world()
    await seedClient(store, { tabs: ['a', 'b'], sidebarOpen: true })
    const next = await service.patch({ client: { sidebarOpen: false } })
    expect(next.client).toEqual({ sidebarOpen: false })
  })

  it('E4: leaves the client group untouched when absent', async () => {
    const { service, store } = world()
    await seedClient(store, { tabs: ['a', 'b'], sidebarOpen: true })
    const next = await service.patch({ appearance: { theme: 'light' } })
    expect(next.client).toEqual({ tabs: ['a', 'b'], sidebarOpen: true })
  })

  it('E5: an empty body is a no-op returning the current document', async () => {
    const { service } = world()
    const before = await service.get()
    expect(await service.patch({})).toEqual(before)
  })

  // R36〔2026-12-13 修订〕: a top-level key that names no known group is a
  // feature-owned group, so a scalar there is a malformed body, not an unknown key.
  it('E6: a top-level key whose value is not a JSON object is INVALID_BODY and changes nothing', async () => {
    const { service, store } = world()
    const before = await store.get(SETTINGS_STORE_KEY)
    for (const bad of [{ theme: 'dark' }, { theme: ['dark'] }, { theme: null }]) {
      await expect(service.patch(bad as unknown as UpdateSettingsBody)).rejects.toMatchObject({
        name: 'SettingsError',
        code: 'INVALID_BODY',
        path: 'theme',
      })
      expect(await store.get(SETTINGS_STORE_KEY)).toEqual(before)
    }
  })

  it('E7: touching the read-only system group is INVALID_KEY and changes nothing', async () => {
    const { service, store } = world()
    const before = await store.get(SETTINGS_STORE_KEY)
    await expect(service.patch({ system: { version: '9.9.9' } })).rejects.toMatchObject({
      code: 'INVALID_KEY',
      path: 'system',
    })
    expect(await store.get(SETTINGS_STORE_KEY)).toEqual(before)
    expect((await service.get()).system).toEqual({ dataDir: '/data', version: '1.0.0' })
  })

  it('E8: an out-of-enum appearance value is INVALID_BODY with a dotted path', async () => {
    const { service } = world()
    const error = await service.patch({ appearance: { theme: 'blue' } }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SettingsError)
    expect(error).toMatchObject({ code: 'INVALID_BODY', path: 'appearance.theme' })
  })

  it('E9: a non-object client group is INVALID_BODY', async () => {
    const { service } = world()
    await expect(service.patch({ client: 'reset' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'client',
    })
  })

  it('rejects a non-object body with INVALID_BODY', async () => {
    const { service } = world()
    await expect(service.patch([['appearance']])).rejects.toMatchObject({ code: 'INVALID_BODY' })
    await expect(service.patch(null)).rejects.toMatchObject({ code: 'INVALID_BODY' })
  })

  it('rejects non-JSON client values with INVALID_BODY', async () => {
    const { service } = world()
    await expect(service.patch({ client: { fn: () => 1 } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'client.fn',
    })
  })

  it('persists the merged groups so a later get sees them', async () => {
    const { service, store } = world()
    await service.patch({ chat: { defaultModelId: 'gpt-x' }, client: { panel: 'open' } })
    const stored = (await store.get(SETTINGS_STORE_KEY)) as Record<string, Record<string, unknown>>
    expect(stored.chat).toEqual({ defaultModelId: 'gpt-x', defaultSandbox: 'workspace-write' })
    expect(stored.client).toEqual({ panel: 'open' })
    expect(stored.system).toBeUndefined()
  })

  it('E33: deep-merges the memory group, keeping untouched fields', async () => {
    const { service } = world()
    const first = await service.patch({ memory: { autoExtract: false } })
    expect(first.memory).toEqual({ autoExtract: false, autoExtractScope: 'project' })
    const second = await service.patch({ memory: { autoExtractScope: 'global' } })
    expect(second.memory).toEqual({ autoExtract: false, autoExtractScope: 'global' })
    expect(second.appearance.theme).toBe('system')
  })

  it('E34: a bad memory field is INVALID_BODY with a dotted path', async () => {
    const { service } = world()
    await expect(service.patch({ memory: { autoExtract: 'yes' } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'memory.autoExtract',
    })
    await expect(service.patch({ memory: { autoExtractScope: 'session' } })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'memory.autoExtractScope',
    })
  })

  it('R32: a pre-C29 stored document without the memory group reads with defaults', async () => {
    const { service, store } = world()
    const legacy = defaultPersisted()
    delete (legacy as { memory?: unknown }).memory
    await store.set(SETTINGS_STORE_KEY, JsonValueSchema.parse(legacy))
    const document = await service.get()
    expect(document.memory).toEqual({ autoExtract: true, autoExtractScope: 'project' })
    // The next patch writes the group back like an ordinary document (R1).
    await service.patch({ appearance: { theme: 'dark' } })
    const stored = (await store.get(SETTINGS_STORE_KEY)) as Record<string, Record<string, unknown>>
    expect(stored.memory).toEqual({ autoExtract: true, autoExtractScope: 'project' })
  })

  it('specs/projects R9 (card P1): patches lastProjectId and defaults a pre-P1 document', async () => {
    const { service, store } = world()
    await service.patch({ projects: { lastProjectId: 'p_a' } })
    expect((await service.get()).projects).toEqual({ lastProjectId: 'p_a' })
    // An explicit null clears the pointer (deep-merge replaces even null).
    await service.patch({ projects: { lastProjectId: null } })
    expect((await service.get()).projects).toEqual({ lastProjectId: null })
    // A pre-P1 stored document without the group reads with the default.
    const legacy = defaultPersisted()
    delete (legacy as { projects?: unknown }).projects
    await store.set(SETTINGS_STORE_KEY, JsonValueSchema.parse(legacy))
    expect((await service.get()).projects).toEqual({ lastProjectId: null })
  })
})
