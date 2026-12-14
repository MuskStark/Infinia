import { z } from 'zod'

import { ToolErrorSchema } from '../events.js'
import { ChatCompatRules } from '../ports/chat.js'

import { ListEnvelopeSchema, type ListEnvelope } from './common.js'
import { ReasoningEfforts } from './session.js'

/**
 * Provider and model resources (S-15 资源字段表「Provider / Model / TestResult」).
 * `apiKey` is write-only (R23): request bodies may carry it, responses always
 * present `hasApiKey` instead.
 */

export const ProviderTypes = ['openai-compatible', 'anthropic', 'gemini'] as const
export const ProviderTypeSchema = z.enum(ProviderTypes)
export type ProviderType = (typeof ProviderTypes)[number]

/**
 * Coarse model kind (S-15 R48〔2026-12-04 补〕; semantics in S-06 R25, ported
 * from Cherry Studio `shared/data/types/model.ts` capabilities): the filter
 * dimension of the model list. The effective value is override ?? catalog
 * capability ?? `chat`.
 */
export const ModelKinds = ['chat', 'embedding', 'image', 'audio', 'rerank'] as const
export const ModelKindSchema = z.enum(ModelKinds)
export type ModelKind = (typeof ModelKinds)[number]

/**
 * Per-model personal override (S-06 R22〔2026-12-04 补〕; HTTP contract S-15
 * R43): sparse facts a user pins on one provider's model. Every field is
 * optional — an omitted field inherits the next layer (the bundled catalog,
 * then the conservative defaults), a present value replaces it. The first
 * slice of the config rule chain: effective model facts are data, never a
 * modelId branch in business code.
 */
export const ModelOverrideSchema = z.strictObject({
  contextWindow: z.number().int().positive().optional(),
  maxOutput: z.number().int().positive().optional(),
  /** Explicit `false` beats a `true` flag from the bundled catalog (R22). */
  reasoning: z.boolean().optional(),
  /** Default effort for sessions on this model; the session setting wins (R22). */
  reasoningEffort: z.enum(ReasoningEfforts).optional(),
  /** Named openai-compatible body transforms (R21), applied in order. */
  compat: z.array(z.enum(ChatCompatRules)).optional(),
  /** Display name, at most 80 characters. */
  displayName: z.string().max(80).optional(),
  /** R48/R25: `false` hides the model from the global list and resolution. */
  enabled: z.boolean().optional(),
  /** R48/R25: the effective kind is override ?? catalog capability ?? chat. */
  kind: ModelKindSchema.optional(),
})
export type ModelOverride = z.infer<typeof ModelOverrideSchema>

/** Effective facts summary for one overridden model id (R22/R43). */
export const EffectiveModelFactsSchema = z.strictObject({
  contextWindow: z.number().int().positive(),
  maxOutput: z.number().int().positive(),
  reasoning: z.boolean(),
})
export type EffectiveModelFacts = z.infer<typeof EffectiveModelFactsSchema>

export const ProviderSchema = z.strictObject({
  id: z.string().startsWith('p_'),
  providerType: ProviderTypeSchema,
  name: z.string(),
  baseUrl: z.string().optional(),
  /** R48〔2026-12-04 补〕: absent (or a legacy record) means enabled. */
  enabled: z.boolean().optional(),
  /** R48: the preset-catalogue instance source; `null` = custom provider. */
  presetId: z.string().nullable().optional(),
  /** Write-only `apiKey` surfaces as this boolean. */
  hasApiKey: z.boolean(),
  /**
   * R48: the write-only `headers` surface as key names only — the response
   * schema has no `headers` field at all, so values can never be echoed
   * (same guarantee as the R23 apiKey rule); `length` is the header count.
   */
  headerNames: z.array(z.string()).optional(),
  /** Sparse per-model overrides (R22); absent = no overrides. */
  models: z.record(z.string(), ModelOverrideSchema).optional(),
  /** Derived facts for every overridden id (R43); `{}` when none are set. */
  effectiveModels: z.record(z.string(), EffectiveModelFactsSchema).optional(),
})
export type Provider = z.infer<typeof ProviderSchema>

/** GET /providers — `{ items: Provider[], nextCursor }`. */
export const ProviderListSchema = ListEnvelopeSchema(ProviderSchema)
export type ProviderList = ListEnvelope<Provider>

export const ModelSchema = z.strictObject({
  id: z.string(),
  providerId: z.string(),
  /** Display name. */
  label: z.string(),
  /** Non-public entries use a conservative default (plan §3.8). */
  contextWindow: z.number().int().positive(),
  maxOutput: z.number().int().nonnegative(),
  /**
   * True when `contextWindow` is the §3.8 conservative default — the bundled
   * catalog has no entry for this id (specs/web R36〔2026-12-04 补〕). Absent
   * means a catalog-sourced value, or an older stored record without the flag.
   */
  contextWindowIsDefault: z.boolean().optional(),
  /** R48〔2026-12-04 补〕: views always carry it; absent stored = enabled. */
  enabled: z.boolean().optional(),
  /** R48: views always carry the effective kind (S-06 R25 chain). */
  kind: ModelKindSchema.optional(),
  /**
   * R51〔2026-12-05 补, card C12〕: `true` marks a custom model — the id has a
   * `Provider.models` override but is not in the synced list (S-06 R28: the
   * view derives from the override). Synced entries never carry the field.
   */
  custom: z.boolean().optional(),
})
export type Model = z.infer<typeof ModelSchema>

/** Shared by GET /providers/:id/models, POST …/models/sync and GET /models. */
export const ModelListSchema = ListEnvelopeSchema(ModelSchema)
export type ModelList = ListEnvelope<Model>

/**
 * POST /providers/:id/models/sync body (S-15 R49〔2026-12-05 补, card C9〕).
 * Absent (or `{}`) = the pre-R49 wholesale replace. With a selection:
 * `add` — subset of the preview's `added` ids to write; `keep` — subset of
 * the preview's `missing` ids to keep stored (unkept missing models lose
 * their override entry too).
 */
export const SyncModelsBodySchema = z.strictObject({
  add: z.array(z.string()).optional(),
  keep: z.array(z.string()).optional(),
})
export type SyncModelsBody = z.infer<typeof SyncModelsBodySchema>

/**
 * POST /providers/:id/models/sync/preview (S-15 R49〔2026-12-05 补, card C9〕;
 * shapes ported from Cherry Studio `types/modelSyncPreviewTypes.ts` — theirs
 * wrap missing rows in `{model, removalReason}`, ours answer bare `Model`s
 * and add the `unchanged` id list the three-section UI needs). The upstream
 * ↔ stored diff; nothing is persisted (S-06 R26).
 */
export const ModelSyncPreviewSchema = z.strictObject({
  /** Upstream models absent from the stored list (Model views). */
  added: z.array(ModelSchema),
  /** Stored models the upstream no longer lists (Model views). */
  missing: z.array(ModelSchema),
  /** Ids present on both sides, ascending. */
  unchanged: z.array(z.string()),
})
export type ModelSyncPreview = z.infer<typeof ModelSyncPreviewSchema>

export const TestResultSchema = z.strictObject({
  ok: z.boolean(),
  latencyMs: z.number().nonnegative().optional(),
  /**
   * R50〔2026-12-05 补, card C10〕: the probed model id — present only when
   * the request carried `{modelId}` (the R24 probe answers without it).
   */
  modelId: z.string().optional(),
  /** Present when `ok` is false. */
  error: ToolErrorSchema.optional(),
})
export type TestResult = z.infer<typeof TestResultSchema>

/**
 * POST /providers/:id/test body (S-15 R50〔2026-12-05 补, card C10〕; domain
 * semantics S-06 R27). Absent (or without `modelId`) = the pre-R50 R24
 * probe, byte-identical. Strict like every body schema (R6).
 */
export const TestRequestSchema = z.strictObject({
  /** Probe exactly this model with one shortest chat request. */
  modelId: z.string().optional(),
})
export type TestRequest = z.infer<typeof TestRequestSchema>

/**
 * The model-id shape of `POST /providers/:id/models` (S-15 R51〔2026-12-05 补,
 * card C12〕): trimmed, whitespace-free, `[A-Za-z0-9._:/-]`, ≤ 200 — the same
 * charset the web drawer's normalisation applies (specs/web R68).
 */
const AddModelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:/-]+$/)

/**
 * POST /providers/:id/models body (S-15 R51〔2026-12-05 补, card C12〕; domain
 * semantics S-06 R28): the id plus exactly the carried `ModelOverride` fields
 * — the route writes one new override entry, never the synced list, and never
 * pre-fills from the catalog (that is UI behaviour). Strict like every body
 * schema (R6).
 */
export const AddModelBodySchema = ModelOverrideSchema.extend({ id: AddModelIdSchema })
export type AddModelBody = z.infer<typeof AddModelBodySchema>

/** POST /providers body. */
export const CreateProviderBodySchema = z.strictObject({
  providerType: ProviderTypeSchema,
  name: z.string(),
  baseUrl: z.string().optional(),
  /** Write-only (R23): never appears in any response. */
  apiKey: z.string().optional(),
  /**
   * Initial model id; when present it seeds the provider's model list so
   * `GET /models` works before the first sync (S-15〔2026-12-03 补〕).
   */
  model: z.string().optional(),
  /** Per-model overrides stored with the new record (R43〔2026-12-04 补〕). */
  models: z.record(z.string(), ModelOverrideSchema).optional(),
  /** R48〔2026-12-04 补〕: enablement; absent = enabled. */
  enabled: z.boolean().optional(),
  /** R48: preset-catalogue instance source; `null` = custom provider. */
  presetId: z.string().nullable().optional(),
  /**
   * R48: custom upstream request headers, write-only — responses carry
   * `headerNames` only; values never appear in any response or log.
   */
  headers: z.record(z.string(), z.string()).optional(),
})
export type CreateProviderBody = z.infer<typeof CreateProviderBodySchema>

/**
 * PATCH /providers/:id body. A missing `apiKey` keeps the stored one; a
 * missing `models`/`headers` keeps the stored ones, a present one replaces
 * them wholesale (`{}` clears; R43/R48〔2026-12-04 补〕). `presetId: null`
 * clears the preset link.
 */
export const UpdateProviderBodySchema = z.strictObject({
  name: z.string().optional(),
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  models: z.record(z.string(), ModelOverrideSchema).optional(),
  enabled: z.boolean().optional(),
  presetId: z.string().nullable().optional(),
  headers: z.record(z.string(), z.string()).optional(),
})
export type UpdateProviderBody = z.infer<typeof UpdateProviderBodySchema>
