import type { ArtifactPort, ArtifactSaveResult } from '@infinia/v2-protocol'

import { isImageOutput } from '../result.js'

/**
 * Over-budget output persistence (specs/tools/SPEC.md R22〔2026-12-04 补〕,
 * card 大结果落盘; design direction from ZCode v2 `tool/README.md` L3
 * resultBudget/artifact and `tool/04-bash.md`「模型 result 映射规则」 —
 * written fresh): when a completed tool result's model-facing text exceeds
 * the tool's budget, the FULL text is saved through the injected
 * `ArtifactPort` and the model sees a `<persisted-output>` placeholder that
 * names the artifact path. Split out of `runner.ts` for the 500-line rule.
 * Pure logic only — the bytes reach the disk through the port, never here.
 */

/** Tools without a declaration share the S-05 trim threshold (R10/R22). */
export const DEFAULT_RESULT_BUDGET_BYTES = 32_768

/** The `<summary>` element carries at most this many bytes of the text. */
export const PERSISTED_PREVIEW_BYTES = 2000

const encoder = new TextEncoder()

/** UTF-8 byte length (the budget's unit). */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength
}

/**
 * The budget in force for one tool: its declaration, else the injected
 * policy budget (specs/context R12/R25〔2026-12-13 补〕), else the default.
 */
export function resultBudgetOf(tool: { resultBudgetBytes?: number }, policyBudget?: number | undefined): number {
  return tool.resultBudgetBytes ?? policyBudget ?? DEFAULT_RESULT_BUDGET_BYTES
}

/**
 * The model-facing text of a successful output, spelled exactly as
 * `tools/result.ts` serializes it for the tool_result. Image-shaped outputs
 * become an image content part instead of text, so they have no model-facing
 * text and are never persisted — the function answers `null` for them.
 */
export function modelFacingText(output: unknown): string | null {
  if (isImageOutput(output)) return null
  return JSON.stringify(output)
}

/**
 * First `limit` UTF-8 bytes of `text`, adjusted down to a code-point
 * boundary so no multi-byte character is split (same care as the S-05 trim).
 */
export function firstUtf8Bytes(text: string, limit: number): string {
  let bytes = 0
  let index = 0
  while (index < text.length) {
    const codePoint = text.codePointAt(index)
    if (codePoint === undefined) break
    const width = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4
    if (bytes + width > limit) break
    bytes += width
    index += codePoint >= 0x10000 ? 2 : 1
  }
  return text.slice(0, index)
}

/** The `<persisted-output>` block the model sees instead of the full text. */
export function persistedOutputPlaceholder(text: string, totalBytes: number, saved: ArtifactSaveResult): string {
  const preview = firstUtf8Bytes(text, PERSISTED_PREVIEW_BYTES)
  const omitted = Math.max(0, totalBytes - PERSISTED_PREVIEW_BYTES)
  return [
    '<persisted-output>',
    `<summary>${preview}</summary>`,
    `<omitted>${omitted} bytes omitted</omitted>`,
    `<artifact path="${saved.path}" size="${saved.sizeBytes}">read it with run-command (e.g. \`sed -n '1,200p' ${saved.path}\`) or read-file in parts</artifact>`,
    '</persisted-output>',
  ].join('\n')
}

/** Everything {@link persistOverBudget} needs from the runner. */
export interface PersistOverBudgetInput {
  /** The wired artifact port; `undefined` → no persistence (trim as today). */
  artifacts: ArtifactPort | undefined
  sessionId: string
  turnId: string
  callId: string
  /** The tool's registry name; becomes the artifact's `name` fragment. */
  toolName: string
  /** The raw (untrimmed) successful output of the call. */
  output: unknown
  /** The tool's inline budget in bytes ({@link resultBudgetOf}). */
  budget: number
}

/**
 * The R22 runner hook, applied to a COMPLETED result before it enters
 * history: over budget + port present + `save` succeeds → the placeholder
 * text (the caller swaps it into the completed output and the tool_result
 * and appends ` (full output saved)` to the summary). Any other case — no
 * port, an image-shaped output, under budget, `save` throwing (the port's
 * `ARTIFACT_WRITE_FAILED` and anything else) — answers `undefined` so the
 * caller keeps today's trimming. The artifact layer never fails the tool.
 */
export async function persistOverBudget(input: PersistOverBudgetInput): Promise<string | undefined> {
  const { artifacts } = input
  if (artifacts === undefined) return undefined
  const text = modelFacingText(input.output)
  if (text === null) return undefined
  const totalBytes = utf8ByteLength(text)
  if (totalBytes <= input.budget) return undefined
  try {
    const saved = await artifacts.save({
      sessionId: input.sessionId,
      turnId: input.turnId,
      toolCallId: input.callId,
      name: input.toolName,
      bytes: text,
    })
    return persistedOutputPlaceholder(text, totalBytes, saved)
  } catch {
    // Save failure (disk, traversal guard, anything): fall back to the trim.
    return undefined
  }
}
