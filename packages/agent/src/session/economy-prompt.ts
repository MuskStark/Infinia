/**
 * Economy mode's system-prompt line (specs/economy R3): appended to the
 * session's prompt while its `economy` switch is on, after the plan-mode
 * line. Read at render time, so the switch reaches the next turn.
 */
export const ECONOMY_PROMPT_LINE =
  'Economy mode is on: when a request needs more than two or three files read, searched, summarised, translated, reformatted, or the same mechanical edit repeated across files, delegate that bulk part to a child agent with the task tool and work from its answer instead of doing it yourself; keep judgement-heavy, ambiguous or cross-cutting work yourself. Give the child a self-contained prompt and check its answer before relying on it.'

/** The economy line under the base prompt (plan line first when both apply). */
export async function withEconomyPromptLine(
  base: () => string | null | Promise<string | null>,
  economy: () => boolean,
): Promise<string | null> {
  const text = (await base()) ?? null
  if (!economy()) return text
  return text === null || text === '' ? ECONOMY_PROMPT_LINE : `${text}\n${ECONOMY_PROMPT_LINE}`
}
