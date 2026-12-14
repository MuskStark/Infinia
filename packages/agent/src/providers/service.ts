import { z } from 'zod'

import {
  ChatSettingsSchema,
  CreateProviderBodySchema,
  UpdateProviderBodySchema,
  type ChatCompatRule,
  type ChatPort,
  type Clock,
  type CreateProviderBody,
  type Model,
  type ModelOverride,
  type ModelSyncPreview,
  type Provider,
  type ReasoningEffort,
  type StorePort,
  type TestResult,
  type UpdateProviderBody,
} from '@infinia/v2-protocol'

import { contextOf } from '../context/index.js'
import type { ModelCatalog } from '../context/index.js'
import { SETTINGS_STORE_KEY } from '../settings/service.js'

import { ProviderError, firstIssuePath } from './errors.js'
import { addCustomModel, removeCustomModel } from './custom-models.js'
import {
  catalogForType,
  type ProviderChatFactory,
  type ResolvedProviderConfig,
} from './factory.js'
import {
  effectiveModel,
  type EffectiveModel,
} from './model-overrides.js'
import {
  requireUpstreamListings,
  wholesaleSyncEntries,
} from './model-listing.js'
import { paginate, type ProviderListQuery, type ProviderPage } from './page.js'
import { providerRecordOfCreate, providerRecordOfPatch } from './record-merge.js'
import {
  buildSyncPreview,
  droppedMissingIds,
  parseSyncSelection,
  selectiveSyncListOf,
} from './sync-preview.js'
import {
  PROVIDER_ID_PREFIX,
  PROVIDER_ITEM_PREFIX,
  PROVIDER_SEQ_KEY,
  StoredProviderSchema,
  StoredSecretSchema,
  idOfKey,
  itemKey,
  modelsKey,
  modelsSourceKey,
  readStored,
  secretKey,
  toStoredJson,
} from './keys.js'
import type { StoredModel, StoredProvider, StoredSecret } from './keys.js'
import {
  disabledResult,
  noFactoryResult,
  noKeyResult,
  parseTestBody,
  runProviderTest,
} from './test-probe.js'
import {
  modelViewsOf,
  providerViewOf,
  requireProviderView,
  storedModelsOf,
  toModelViews,
} from './views.js'

/**
 * Provider configuration service (S-15 provider routes, R23 key hygiene, R11
 * model resolution; card: 配置存 KV，apiKey 在私有键里只写不读). No I/O of its
 * own: storage goes through the injected `StorePort`, every model call goes
 * through the injected {@link ProviderChatFactory} — the core never touches
 * `fetch`. Effective model facts = override ?? catalog ?? defaults (S-06 R22).
 */

export { DEFAULT_LIMIT, MAX_LIMIT } from './page.js'
export type { ProviderListQuery, ProviderPage } from './page.js'

export interface ProviderServiceOptions {
  store: StorePort
  clock: Clock
  /** Chat factory the service builds probe/resolution ports through. */
  chatFactory?: ProviderChatFactory
}

/** A `resolveChat` success: port plus the R11-resolved model and its facts. */
export interface ResolvedChat {
  port: ChatPort
  modelId: string
  providerId: string
  /** Effective facts (R22): override ?? catalog ?? defaults. */
  contextWindow: number
  maxOutput: number
  reasoning: boolean
  /** The model override's default effort; the session setting wins (R22). */
  reasoningEffort?: ReasoningEffort
  /** The model override's compat rules; `[]` when none (R21/R22). */
  compat: ChatCompatRule[]
}

/** R11 outcome: a usable chat, or the reason no model could be resolved. */
export type ChatResolution = ResolvedChat | { error: 'UNPROCESSABLE_NO_MODEL'; message: string }

export class ProviderService {
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly chatFactory: ProviderChatFactory | undefined

  constructor(options: ProviderServiceOptions) {
    this.store = options.store
    this.clock = options.clock
    this.chatFactory = options.chatFactory
  }

  // --- CRUD (S-15 提供商 routes) ---------------------------------------------

  /** `GET /providers` — every provider, `apiKey` surfaced as `hasApiKey` (R23). */
  async list(query?: ProviderListQuery): Promise<ProviderPage<Provider>> {
    const items: Provider[] = []
    for (const id of await this.providerIds()) {
      const view = await providerViewOf(this.store, this.catalog(), id)
      if (view !== null) items.push(view)
    }
    return paginate(items, (provider) => provider.id, query)
  }

  /**
   * `POST /providers` — 201; the write-only key lands in its private KV slot.
   * A body carrying `model` seeds that model into the provider's list so the
   * menus work before the first sync (S-15〔2026-12-03 补〕; limits from the
   * static catalog, label = id — same shape the catalog fallback writes).
   */
  async create(body: unknown): Promise<Provider> {
    const parsed = CreateProviderBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new ProviderError('INVALID_BODY', 'provider body failed schema validation', firstIssuePath(parsed.error))
    }
    const data: CreateProviderBody = parsed.data
    const id = await this.nextId()
    await this.store.set(itemKey(id), toStoredJson(providerRecordOfCreate(id, data)))
    await this.writeSecret(id, data.apiKey)
    if (data.model !== undefined) {
      const limits = contextOf(data.model, this.catalog())
      const seeded: StoredModel[] = [
        { id: data.model, label: data.model, contextWindow: limits.contextWindow, maxOutput: limits.maxOutput },
      ]
      await this.store.set(modelsKey(id), toStoredJson(seeded))
      await this.store.set(modelsSourceKey(id), toStoredJson({ source: 'seed' }))
    }
    return requireProviderView(this.store, this.catalog(), id)
  }

  /**
   * `PATCH /providers/:id` — fields absent from the body stay unchanged; a
   * missing (or empty) `apiKey` keeps the stored secret (R23). R48: absent
   * `enabled`/`presetId`/`headers` keep the stored ones, present ones replace
   * wholesale (`{}` headers clears; `presetId: null` clears the preset link).
   */
  async update(providerId: string, body: unknown): Promise<Provider> {
    const parsed = UpdateProviderBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new ProviderError('INVALID_BODY', 'provider patch failed schema validation', firstIssuePath(parsed.error))
    }
    const data: UpdateProviderBody = parsed.data
    const record = await this.requireRecord(providerId)
    await this.store.set(itemKey(providerId), toStoredJson(providerRecordOfPatch(record, data)))
    await this.writeSecret(providerId, data.apiKey)
    return requireProviderView(this.store, this.catalog(), providerId)
  }

  /** `DELETE /providers/:id` — record, private key and synced models all go. */
  async remove(providerId: string): Promise<void> {
    await this.requireRecord(providerId)
    await this.store.delete(itemKey(providerId))
    await this.store.delete(secretKey(providerId))
    await this.store.delete(modelsKey(providerId))
    await this.store.delete(modelsSourceKey(providerId))
  }

  // --- models (S-15 模型 routes) ----------------------------------------------

  /** `GET /providers/:id/models` — the synced list plus the R28 custom views. */
  async models(providerId: string, query?: ProviderListQuery): Promise<ProviderPage<Model>> {
    await this.requireRecord(providerId)
    return paginate(await modelViewsOf(this.store, this.catalog(), providerId), (model) => model.id, query)
  }

  /**
   * `POST /providers/:id/models/sync/preview` — the upstream↔stored diff
   * without persisting anything (S-15 R49〔2026-12-05 补, card C9〕; diff
   * semantics S-06 R26). No catalog fallback: without the listing capability
   * or a stored key this is `UPSTREAM_PROVIDER_FAILED` (E60).
   */
  async previewModels(providerId: string): Promise<ModelSyncPreview> {
    const record = await this.requireRecord(providerId)
    const upstream = await requireUpstreamListings(this.chatFactory, record, await this.readSecret(providerId))
    const stored = await storedModelsOf(this.store, providerId)
    return buildSyncPreview({ catalog: this.catalog(), providerId, stored, upstream, overrides: record.models })
  }

  /**
   * `POST /providers/:id/models/sync` — refresh and persist the model list
   * (S-15 R49〔2026-12-05 补, card C9〕). An absent body keeps the pre-R49
   * wholesale replace (E55); a `{add,keep}` selection re-fetches the upstream
   * listing — no preview cache, the simpler contract — and writes fresh
   * entries for the unchanged + `add` ids while keeping the `keep` selection
   * verbatim; a dropped missing model loses its override entry with its list
   * row (R49). Upstream failures are `UPSTREAM_PROVIDER_FAILED` (E20),
   * redacted; the selection path has no catalog fallback (E60).
   */
  async syncModels(
    providerId: string,
    body: unknown = undefined,
    query?: ProviderListQuery,
  ): Promise<ProviderPage<Model>> {
    const record = await this.requireRecord(providerId)
    const selection = parseSyncSelection(body)
    const secret = await this.readSecret(providerId)
    if (selection === undefined) return this.wholesaleSync(record, secret, query)
    const upstream = await requireUpstreamListings(this.chatFactory, record, secret)
    const stored = await storedModelsOf(this.store, providerId)
    const entries = selectiveSyncListOf({ catalog: this.catalog(), stored, upstream, add: selection.add, keep: selection.keep })
    await this.store.set(modelsKey(providerId), toStoredJson(entries))
    await this.store.set(modelsSourceKey(providerId), toStoredJson({ source: 'upstream' }))
    const dropped = droppedMissingIds(stored, upstream, selection.keep)
    let overrides = record.models
    if (dropped.size > 0 && overrides !== undefined) {
      const next: Record<string, ModelOverride> = {}
      for (const [id, override] of Object.entries(overrides)) if (!dropped.has(id)) next[id] = override
      await this.store.set(itemKey(providerId), toStoredJson({ ...record, models: next }))
      overrides = next
    }
    // R28〔2026-12-05 补〕: custom (override-only) ids ride the response — a
    // client that replaces its cache wholesale keeps seeing them (E66).
    return paginate(toModelViews(this.catalog(), providerId, entries, overrides), (model) => model.id, query)
  }

  /** The pre-R49 wholesale replace: upstream listing wins, fallback marked. */
  private async wholesaleSync(
    record: StoredProvider,
    secret: StoredSecret | null,
    query?: ProviderListQuery,
  ): Promise<ProviderPage<Model>> {
    const { entries, source } = await wholesaleSyncEntries(this.chatFactory, record, secret, this.catalog())
    await this.store.set(modelsKey(record.id), toStoredJson(entries))
    await this.store.set(modelsSourceKey(record.id), toStoredJson({ source }))
    // R28: the custom views ride the response too (their overrides survive).
    return paginate(toModelViews(this.catalog(), record.id, entries, record.models), (model) => model.id, query)
  }

  /**
   * `GET /models` — every provider's synced models, provider then model id.
   * R48〔2026-12-04 补〕: providers with `enabled === false` drop out whole,
   * and so does a model whose override carries `enabled: false`.
   */
  async listAllModels(query?: ProviderListQuery): Promise<ProviderPage<Model>> {
    const items: Model[] = []
    for (const providerId of await this.providerIds()) {
      const record = await this.requireRecord(providerId)
      if (record.enabled === false) continue
      items.push(...(await modelViewsOf(this.store, this.catalog(), providerId)).filter((model) => model.enabled))
    }
    items.sort((a, b) => {
      if (a.providerId !== b.providerId) return a.providerId < b.providerId ? -1 : 1
      return a.id < b.id ? -1 : 1
    })
    return paginate(items, (model) => `${model.providerId}:${model.id}`, query)
  }

  // --- 启动域 (S-15 GET /setup/status) ----------------------------------------

  /**
   * The `needsSetup` inputs (启动域): `hasProvider` — at least one provider has
   * a stored key (R23's "configured"); `hasDefaultModel` — the settings
   * document sets `chat.defaultModelId` (R11). The route turns the pair into
   * `needsSetup = !(hasProvider && hasDefaultModel)`. R48: a disabled provider
   * does not count — the setup probe skips it.
   */
  async isConfigured(): Promise<{ hasProvider: boolean; hasDefaultModel: boolean }> {
    let hasProvider = false
    for (const id of await this.providerIds()) {
      const record = await this.requireRecord(id)
      if (record.enabled === false) continue
      if ((await this.readSecret(id)) !== null) {
        hasProvider = true
        break
      }
    }
    return { hasProvider, hasDefaultModel: (await this.defaultModelId()) !== null }
  }

  // --- test (S-15 R24/R50) -------------------------------------------------------

  /**
   * `POST /providers/:id/test` — the upstream verdict is data (`ok`), never
   * an HTTP error (R24). R50〔2026-12-05 补, card C10〕: a body carrying
   * `modelId` probes that one model with a shortest chat request under a
   * 30 s cap; without a body the R24 behaviour is byte-identical. The probe
   * selection and both request shapes live in `test-probe.ts` (this file
   * stays under the 500-line ceiling); the service owns the preconditions:
   * the record must exist, R48 disablement and a missing stored key answer
   * without contacting anything.
   */
  async test(providerId: string, body: unknown = undefined): Promise<TestResult> {
    const request = parseTestBody(body)
    const record = await this.requireRecord(providerId)
    // R48〔2026-12-04 补〕: a disabled provider is probed by nothing — the
    // connection test answers `PROVIDER_DISABLED` without contacting the
    // upstream (and without reading the key slot).
    if (record.enabled === false) return disabledResult(providerId)
    const secret = await this.readSecret(providerId)
    if (secret === null) return noKeyResult(providerId)
    const factory = this.chatFactory
    if (factory === undefined) return noFactoryResult()
    return runProviderTest({
      record,
      apiKey: secret.apiKey,
      factory,
      clock: this.clock,
      modelId: request?.modelId,
      connection: (model) => this.connection(record, secret.apiKey, model),
      hasServedModel: () => this.hasServedModel(providerId),
    })
  }

  // --- R11 resolution ----------------------------------------------------------

  /**
   * R11 order: the session's `model`, else settings `chat.defaultModelId`; a
   * provider is picked from the configured ones (stored key present), preferring
   * those whose synced model list contains the id — or, since R28〔2026-12-05 补〕,
   * whose override map does (a custom id, same precedence). No model id, no
   * configured provider or no stored key yield `{error: 'UNPROCESSABLE_NO_MODEL'}`
   * with the reason in `message` — the caller turns that into the 422.
   * R48〔2026-12-04 补〕: providers with `enabled === false` never enter the
   * candidate set, and a model whose override disables it is not served.
   */
  async resolveChat(sessionModel: string | null | undefined): Promise<ChatResolution> {
    const fail = (message: string): ChatResolution => ({ error: 'UNPROCESSABLE_NO_MODEL', message })
    const modelId = sessionModel ?? (await this.defaultModelId())
    if (modelId === null || modelId === '') {
      return fail('no model: the session has no model and settings chat.defaultModelId is unset (R11)')
    }
    if (this.chatFactory === undefined) return fail(`no model '${modelId}': no chat factory is configured`)
    const configured: Array<{ id: string; apiKey: string }> = []
    for (const id of await this.providerIds()) {
      const record = await this.requireRecord(id)
      if (record.enabled === false) continue
      const secret = await this.readSecret(id)
      if (secret !== null) configured.push({ id, apiKey: secret.apiKey })
    }
    let chosen = configured[0]
    if (chosen === undefined) return fail(`no model '${modelId}': no provider has a stored API key`)
    for (const candidate of configured) {
      if (await this.servesModel(candidate.id, modelId)) {
        chosen = candidate
        break
      }
    }
    const record = await this.requireRecord(chosen.id)
    // R48〔2026-12-04 补〕: an override-disabled model is not served. (A model
    // absent from every synced list keeps its R11 fallback to the first
    // configured provider — only an explicit `enabled: false` blocks it.)
    if (record.models?.[modelId]?.enabled === false) {
      return fail(`no model '${modelId}': it is disabled on provider '${record.id}' (R48)`)
    }
    // R22: effective facts = override ?? catalog ?? defaults; the override's
    // compat rules and default effort ride along.
    const model = this.effectiveModel(modelId, record)
    return {
      port: this.chatFactory.create(await this.connection(record, chosen.apiKey, modelId)),
      modelId,
      providerId: record.id,
      contextWindow: model.contextWindow,
      maxOutput: model.maxOutput,
      reasoning: model.reasoning,
      ...(model.reasoningEffort !== undefined ? { reasoningEffort: model.reasoningEffort } : {}),
      compat: model.compat,
    }
  }

  /** R22: the effective model — the same facts `resolveChat` returns. */
  effectiveModel(modelId: string, provider: StoredProvider): EffectiveModel {
    return effectiveModel(this.catalog(), modelId, provider)
  }

  // --- custom models (S-15 R51〔2026-12-05 补, card C12〕; S-06 R28) ------------

  /** `POST /providers/:id/models` — the logic lives in `custom-models.ts`. */
  addModel(providerId: string, body: unknown): Promise<Model> {
    return addCustomModel({ store: this.store, catalog: this.catalog(), providerId, body })
  }

  /** `DELETE /providers/:id/models/:modelId` — same delegation as {@link addModel}. */
  removeModel(providerId: string, modelId: string): Promise<void> {
    return removeCustomModel({ store: this.store, providerId, modelId })
  }

  // --- internals ---------------------------------------------------------------

  /** Factory config; `model` defaults to the probe model of the provider. */
  private async connection(
    record: StoredProvider,
    apiKey: string,
    model?: string,
  ): Promise<ResolvedProviderConfig> {
    return {
      providerType: record.providerType,
      apiKey,
      model: model ?? (await this.probeModel(record)),
      ...(record.baseUrl === undefined ? {} : { baseUrl: record.baseUrl }),
      // R25/S-15 R48: the custom headers ride to the adapters, which merge
      // them into every upstream request (values never logged, R7/R23).
      ...(record.headers === undefined ? {} : { extraHeaders: record.headers }),
    }
  }

  /**
   * Whether this provider covers the id: its synced list contains it, or —
   * R28〔2026-12-05 补, card C12〕 — an override exists for it (a custom id
   * routes to its provider, same precedence as a synced id).
   */
  private async servesModel(providerId: string, modelId: string): Promise<boolean> {
    if ((await storedModelsOf(this.store, providerId)).some((model) => model.id === modelId)) return true
    return (await this.requireRecord(providerId)).models?.[modelId] !== undefined
  }

  /**
   * Whether a stored model is known to be served by this provider: the list
   * came from an upstream listing or was typed by the user. A list that is
   * only the catalog fallback — or a legacy list of unknown origin — is not.
   */
  private async hasServedModel(providerId: string): Promise<boolean> {
    if ((await storedModelsOf(this.store, providerId)).length === 0) return false
    const marked = await readStored(this.store, modelsSourceKey(providerId), z.object({ source: z.enum(['upstream', 'seed', 'catalog']) }))
    return marked?.source === 'upstream' || marked?.source === 'seed'
  }

  /** The port's model for probes: a synced id, else a catalog id of the type. */
  private async probeModel(record: StoredProvider): Promise<string> {
    const stored = await storedModelsOf(this.store, record.id)
    const first = stored[0]
    if (first !== undefined) return first.id
    const fallback = catalogForType(this.catalog(), record.providerType)[0]
    return fallback !== undefined ? fallback.id : 'default'
  }

  private catalog(): ModelCatalog {
    return this.chatFactory?.catalog ?? []
  }

  /** Empty-string keys count as "no key" — they are never stored (R23). */
  private async writeSecret(providerId: string, apiKey: string | undefined): Promise<void> {
    if (apiKey === undefined || apiKey === '') return
    await this.store.set(secretKey(providerId), toStoredJson(StoredSecretSchema.parse({ apiKey })))
  }

  private readSecret(providerId: string): Promise<StoredSecret | null> {
    return readStored(this.store, secretKey(providerId), StoredSecretSchema)
  }

  private async requireRecord(providerId: string): Promise<StoredProvider> {
    const record = await readStored(this.store, itemKey(providerId), StoredProviderSchema)
    if (record === null) throw new ProviderError('PROVIDER_NOT_FOUND', `provider '${providerId}' does not exist`)
    return record
  }

  private async providerIds(): Promise<string[]> {
    const keys = await this.store.list(PROVIDER_ITEM_PREFIX)
    const ids = keys
      .map((key) => idOfKey(key, PROVIDER_ITEM_PREFIX))
      .filter((id): id is string => id !== null)
    return ids.sort((a, b) => (a < b ? -1 : 1))
  }

  private async nextId(): Promise<string> {
    const raw = await this.store.get(PROVIDER_SEQ_KEY)
    const seq = typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw + 1 : 1
    await this.store.set(PROVIDER_SEQ_KEY, seq)
    return `${PROVIDER_ID_PREFIX}${seq}`
  }

  /** The settings document's `chat.defaultModelId`, `null` when unset/unreadable. */
  private async defaultModelId(): Promise<string | null> {
    const raw = await this.store.get(SETTINGS_STORE_KEY)
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
    const chat = ChatSettingsSchema.safeParse((raw as Record<string, unknown>)['chat'])
    return chat.success ? chat.data.defaultModelId : null
  }
}
