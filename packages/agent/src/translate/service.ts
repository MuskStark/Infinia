import type { ChatPort, ChatRequest } from '@infinia/v2-protocol'

/**
 * Translation (〔2026-12-13 补〕specs/settings R43, specs/web R96 修订): one
 * plain-text `ChatPort.stream` request — a fixed system prompt, the text as
 * the user message, no tools — and the answer is the concatenated text
 * deltas. The model comes from the host's role chain (翻译模型 → 快速模型 →
 * 默认模型); the service only asks the host to resolve a model.
 */

/** System prompt; `{target}` is the target language as the user named it. */
export const TRANSLATE_SYSTEM_PROMPT =
  'You are a translator. Translate everything the user sends into {target}. ' +
  'Output only the translation. Keep markdown structure, code blocks, URLs and inline code exactly as they are; ' +
  'do not translate code, do not add notes or explanations.'

/** Error codes of the translate route (the HTTP layer maps them onto the envelope). */
export type TranslateErrorCode = 'UNPROCESSABLE_NO_MODEL'

export class TranslateError extends Error {
  readonly code: TranslateErrorCode

  constructor(code: TranslateErrorCode, message: string) {
    super(message)
    this.name = 'TranslateError'
    this.code = code
  }
}

/** One resolved model: its port and the id that answered. */
export interface TranslateModel {
  port: ChatPort
  modelId: string
}

export interface TranslateServiceOptions {
  /**
   * The role chain: asked for the translate model, then the quick model,
   * then `null` (the default). Answers `null` when that model cannot be
   * resolved (no provider, no key, unknown id).
   */
  resolve(modelId: string | null): Promise<TranslateModel | null>
  /** The 翻译模型 role; `null` = none. */
  translateModel(): string | null
  /** The 快速模型 role; `null` = none. */
  quickModel(): string | null
}

/** Output budget of one translation; long messages are translated in whole. */
export const TRANSLATE_MAX_OUTPUT_TOKENS = 8_192

export class TranslateService {
  constructor(private readonly options: TranslateServiceOptions) {}

  async translate(input: { text: string; target: string }, signal: AbortSignal): Promise<{ text: string; modelId: string }> {
    const { resolve, translateModel, quickModel } = this.options
    const dedicated = translateModel()
    const quick = quickModel()
    const resolved =
      (dedicated === null ? null : await resolve(dedicated)) ??
      (quick === null || quick === dedicated ? null : await resolve(quick)) ??
      (await resolve(null))
    if (resolved === null) {
      throw new TranslateError('UNPROCESSABLE_NO_MODEL', 'no model is configured for translation')
    }
    const request: ChatRequest = {
      messages: [
        { role: 'system', content: [{ type: 'text', text: TRANSLATE_SYSTEM_PROMPT.replace('{target}', input.target) }] },
        { role: 'user', content: [{ type: 'text', text: input.text }] },
      ],
      maxOutputTokens: TRANSLATE_MAX_OUTPUT_TOKENS,
    }
    let text = ''
    for await (const event of resolved.port.stream(request, signal)) {
      if (event.type === 'text.delta') text += event.delta
    }
    return { text: text.trim(), modelId: resolved.modelId }
  }
}
