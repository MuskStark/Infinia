import type { ChatRequest, ReasoningEffort } from '@infinia/v2-protocol'

/**
 * Provider-side reasoning resolution (S-06 R20, card C17 item 4): the stored
 * per-session/per-model reasoning effort — once a selection object carries it
 * — resolves to the exact `reasoning` field the model request spreads in.
 * Today no per-session model selection object exists (the session's `model`
 * is a plain id string) and the `ChatRequest` options are assembled in
 * `turn/round.ts` (outside the provider domain), so this module is the
 * provider-side half: pure, I/O-free, and the one-line wiring in the turn
 * machine is `...resolveReasoning(<stored effort>)` inside
 * `assembleRequest`'s base request.
 */

/**
 * The request fields a stored effort resolves to: `{}` when unset (nothing
 * is added to the request) or `{ reasoning: { effort } }` when set (R20).
 */
export function resolveReasoning(
  effort: ReasoningEffort | null | undefined,
): Partial<Pick<ChatRequest, 'reasoning'>> {
  return effort === null || effort === undefined ? {} : { reasoning: { effort } }
}
