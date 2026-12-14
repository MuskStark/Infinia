// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: collapsed port of upstream
// `ModelList/ModelDrawer/modelPurpose.ts` + the pure helpers this card needs
// from `helpers.ts` — Cherry's endpointTypes/capabilities/modalities purpose
// machinery maps onto our single `ModelKind` (the R48 override chain), the id
// normalisation keeps the upstream trim + no-whitespace + `[A-Za-z0-9._:/-]`
// shape, and the form draft/build/validate layer re-homes the retired
// ModelOverrides editor's field semantics (specs/web R67/R68: empty/inherit
// fields stay absent from the stored override; the complete-map PATCH rides
// with `withModelOverride`).
import type { ChatCompatRule, Model, ModelKind, ModelOverride, Provider, ReasoningEffort } from '@infinia/v2-protocol'
import { ChatCompatRules } from '@infinia/v2-protocol'

/** The purposes the drawer's 类型 radio offers — exactly the five kinds. */
export const MODEL_PURPOSES: readonly ModelKind[] = ['chat', 'embedding', 'image', 'audio', 'rerank']

/** The 推理 select: the override only has true/false, so inherit deletes it. */
export type TriStateReasoning = 'inherit' | 'true' | 'false'

/** The 默认思考强度 select: inherit deletes the field. */
export type EffortChoice = 'inherit' | ReasoningEffort

/** The compat checkboxes hold a checked subset in protocol order. */
export type CompatChoice = ChatCompatRule[]

/** The drawer's draft (R67): string drafts for the numeric fields, '' = inherit. */
export interface ModelFormState {
  id: string
  displayName: string
  kind: ModelKind
  contextWindow: string
  maxOutput: string
  reasoning: TriStateReasoning
  effort: EffortChoice
  compat: CompatChoice
  enabled: boolean
}

/**
 * The form's purpose radio initial (R48 chain): the override's pinned `kind`
 * wins, the model view's effective kind is second, `chat` last.
 */
export function inferModelPurpose(model: Model, override?: ModelOverride): ModelKind {
  return override?.kind ?? model.kind ?? 'chat'
}

/**
 * The override fragment a chosen purpose maps to (upstream `applyModelPurpose`
 * collapsed): exactly the `kind` pin. No purpose invents capability defaults —
 * the chat purpose in particular does not preset `reasoning` (R22 semantics
 * stay user-owned).
 */
export function purposeToOverride(purpose: ModelKind): Pick<ModelOverride, 'kind'> {
  return { kind: purpose }
}

/** Upstream helpers.ts: trims; interior whitespace survives and fails `isValidModelId`. */
export function normalizeModelId(raw: string): string {
  return raw.trim()
}

/** The upstream id charset — no whitespace, `[A-Za-z0-9._:/-]` only. */
const MODEL_ID_PATTERN = /^[A-Za-z0-9._:/-]+$/

export function isValidModelId(id: string): boolean {
  return id !== '' && MODEL_ID_PATTERN.test(id)
}

/** The form draft for one model (R67): effective values prefill, inherit stays empty. */
export function initialForm(model: Model, override?: ModelOverride): ModelFormState {
  return {
    id: model.id,
    displayName: override?.displayName ?? '',
    kind: inferModelPurpose(model, override),
    contextWindow: override?.contextWindow !== undefined ? String(override.contextWindow) : '',
    maxOutput: override?.maxOutput !== undefined ? String(override.maxOutput) : '',
    reasoning: override?.reasoning === true ? 'true' : override?.reasoning === false ? 'false' : 'inherit',
    effort: override?.reasoningEffort ?? 'inherit',
    compat: ChatCompatRules.filter((rule) => override?.compat?.includes(rule)),
    enabled: override?.enabled !== false,
  }
}

/**
 * The stored override the draft builds (R67): empty/inherit fields stay
 * absent (deleting the pin falls back to the R48 chain), `kind` always rides
 * (the radio has a definite value — the form replaces the entry wholesale,
 * S-15 R43), `enabled:false` is written only when the switch is off.
 */
export function buildOverride(form: ModelFormState): ModelOverride {
  const override: ModelOverride = purposeToOverride(form.kind)
  const displayName = form.displayName.trim()
  if (displayName !== '') override.displayName = displayName
  const contextWindow = positiveIntegerOf(form.contextWindow)
  if (contextWindow !== undefined) override.contextWindow = contextWindow
  const maxOutput = positiveIntegerOf(form.maxOutput)
  if (maxOutput !== undefined) override.maxOutput = maxOutput
  if (form.reasoning === 'true') override.reasoning = true
  if (form.reasoning === 'false') override.reasoning = false
  if (form.effort !== 'inherit') override.reasoningEffort = form.effort
  if (form.compat.length > 0) override.compat = ChatCompatRules.filter((rule) => form.compat.includes(rule))
  if (!form.enabled) override.enabled = false
  return override
}

/** The positive integer a limit draft holds, `undefined` while it inherits. */
function positiveIntegerOf(draft: string): number | undefined {
  if (draft.trim() === '') return undefined
  const value = Number(draft)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

export type ModelIdError = 'required' | 'invalid' | 'taken'

export interface ModelFormErrors {
  id?: ModelIdError
  displayName?: 'tooLong'
  contextWindow?: 'invalid'
  maxOutput?: 'invalid'
}

/** Anything the save must stay disabled for. */
export function hasErrors(errors: ModelFormErrors): boolean {
  return errors.id !== undefined || errors.displayName !== undefined || errors.contextWindow !== undefined || errors.maxOutput !== undefined
}

/**
 * Validation (R67/R70): the display name caps at 80, the limit drafts must be
 * empty or positive integers, and in add mode the id must be valid AND new —
 * any valid free id is addable since R70 (the backend derives the model view
 * from the override, S-06 R28), so an id that already exists on the provider
 * (synced or overridden — the server answers 409 for both) is `taken`. Edit
 * mode never re-validates the locked id.
 */
export function validateForm(
  form: ModelFormState,
  opts: { isAdd: boolean; syncedIds: ReadonlySet<string>; overriddenIds: ReadonlySet<string> },
): ModelFormErrors {
  const errors: ModelFormErrors = {}
  if (opts.isAdd) {
    const id = normalizeModelId(form.id)
    if (id === '') errors.id = 'required'
    else if (!isValidModelId(id)) errors.id = 'invalid'
    else if (opts.overriddenIds.has(id) || opts.syncedIds.has(id)) errors.id = 'taken'
  }
  if (form.displayName.trim().length > 80) errors.displayName = 'tooLong'
  if (form.contextWindow.trim() !== '' && positiveIntegerOf(form.contextWindow) === undefined) {
    errors.contextWindow = 'invalid'
  }
  if (form.maxOutput.trim() !== '' && positiveIntegerOf(form.maxOutput) === undefined) {
    errors.maxOutput = 'invalid'
  }
  return errors
}

/**
 * The COMPLETE `models` map with one entry set to the form's override
 * (R67/R68) — untouched entries are copied verbatim; callers PATCH the result.
 */
export function withModelOverride(
  provider: Pick<Provider, 'models'>,
  modelId: string,
  override: ModelOverride,
): Record<string, ModelOverride> {
  return { ...(provider.models ?? {}), [modelId]: override }
}
