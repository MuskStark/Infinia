import { z } from 'zod'

/**
 * Translation (〔2026-12-13 补〕specs/settings R43, the message footer's
 * 翻译 action): one plain-text model request behind `POST /api/v1/translate`.
 * The model is the 翻译模型 role, else the 快速模型 role, else the default.
 */

/** Text budget of one request; a longer message is refused, not cut. */
export const TRANSLATE_TEXT_MAX_CHARS = 20_000
export const TRANSLATE_TARGET_MAX_CHARS = 40

export const TranslateBodySchema = z.strictObject({
  text: z.string().min(1).max(TRANSLATE_TEXT_MAX_CHARS),
  /** Target language as the user names it (`中文`, `English`, …). */
  target: z.string().trim().min(1).max(TRANSLATE_TARGET_MAX_CHARS),
})
export type TranslateBody = z.infer<typeof TranslateBodySchema>

export const TranslateResultSchema = z.strictObject({
  text: z.string(),
  /** The model that answered (the role chain's first resolvable model). */
  modelId: z.string(),
})
export type TranslateResult = z.infer<typeof TranslateResultSchema>
