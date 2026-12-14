export {
  ProviderService,
  DEFAULT_LIMIT as PROVIDER_DEFAULT_LIMIT,
  MAX_LIMIT as PROVIDER_MAX_LIMIT,
} from './service.js'
export type {
  ChatResolution,
  ProviderListQuery,
  ProviderPage,
  ProviderServiceOptions,
  ResolvedChat,
} from './service.js'
export { ProviderError, redactSecret, upstreamCodeOf } from './errors.js'
export type { ProviderErrorCode } from './errors.js'
export {
  PROVIDER_ID_PREFIX,
  PROVIDER_ITEM_PREFIX,
  PROVIDER_MODELS_PREFIX,
  PROVIDER_SECRET_PREFIX,
  PROVIDER_SEQ_KEY,
  StoredModelSchema,
  StoredProviderSchema,
  StoredSecretSchema,
} from './keys.js'
export type { StoredModel, StoredProvider, StoredSecret } from './keys.js'
export { catalogForType } from './factory.js'
export type {
  ProviderChatFactory,
  ProviderConnection,
  ProviderModelListing,
  ResolvedProviderConfig,
} from './factory.js'
export { resolveReasoning } from './reasoning.js'
// `effectiveModel` itself stays module-local: `session/session-wiring.js`
// already owns that name in the package barrel — the public surface is the
// `ProviderService.effectiveModel(modelId, provider)` method (S-06 R22).
export {
  effectiveModelFacts,
  effectiveModelsOf,
  modelDefaultEffort,
  resolveCompatFor,
} from './model-overrides.js'
export type { EffectiveModel, ProviderOverrides } from './model-overrides.js'
export type { ReasoningEffort } from '@infinia/v2-protocol'
