import { PromptSuggestService, TranslateService } from '@infinia/v2-agent'
import type { ProviderService, SuggestEntry } from '@infinia/v2-agent'
import type { ModelRoles } from '@infinia/v2-protocol'

/**
 * The model-role group `ext.models` (specs/settings R43〔2026-12-13 补〕): the
 * one place that reads the two roles. 快速模型 is the model of background
 * work — memory extraction, a compaction summary without its own model, the
 * retry fallback without its own model, translation without its own model,
 * and the composer's input suggestion (specs/http R47, card W-A);
 * 翻译模型 serves the message 翻译 action. The holders are kept fresh by
 * `readExtensionSettings`, so a change applies from the next request.
 */

export interface ModelRolesSource {
  current: ModelRoles
}

/**
 * The translate route's seam (the server's structural `translate(text,
 * target, signal)`) over the role chain 翻译模型 → 快速模型 → 默认模型.
 */
export function createTranslateSeam(providers: ProviderService, roles: ModelRolesSource): { translate(text: string, target: string, signal: AbortSignal): Promise<{ text: string; modelId: string }> } {
  const service = new TranslateService({
    resolve: async (modelId) => {
      const resolved = await providers.resolveChat(modelId)
      return 'error' in resolved ? null : { port: resolved.port, modelId: resolved.modelId }
    },
    translateModel: () => roles.current.translateModelId,
    quickModel: () => roles.current.quickModelId,
  })
  return {
    translate: (text, target, signal) => service.translate({ text, target }, signal),
  }
}

/**
 * The suggest route's seam (specs/http R47, card W-A): the server's
 * structural `suggest(entries, signal)` over the role chain 快速模型 →
 * 默认模型 (no translate role). The route derives the entries from the fold.
 */
export function createSuggestSeam(providers: ProviderService, roles: ModelRolesSource): { suggest(entries: readonly SuggestEntry[], signal: AbortSignal): Promise<{ text: string; modelId: string }> } {
  const service = new PromptSuggestService({
    resolve: async (modelId) => {
      const resolved = await providers.resolveChat(modelId)
      return 'error' in resolved ? null : { port: resolved.port, modelId: resolved.modelId }
    },
    quickModel: () => roles.current.quickModelId,
  })
  return {
    suggest: (entries, signal) => service.suggest({ entries }, signal),
  }
}
