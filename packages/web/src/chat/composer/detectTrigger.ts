/*
 * Trigger-token detection for the `@` / `/` panels (card F2.11). A trigger is
 * the draft's trailing whitespace-free token: it opens the mention panel when
 * it starts with `@` and the skill panel when it starts with `/`. The query is
 * the text after the trigger character (empty when the user just typed it), so
 * "@src/ap" filters to `src/ap…` while "hi @" opens the unfiltered list.
 */
export type TriggerKind = 'mention' | 'skill'

export interface TriggerToken {
  kind: TriggerKind
  /** The full trailing token, `@src/ap` — removed from the draft on confirm. */
  token: string
  /** Filter text after the trigger character. */
  query: string
}

export function detectTrigger(value: string): TriggerToken | null {
  const match = /(?:^|\s)([@/][^\s]*)$/.exec(value)
  const token = match?.[1]
  if (token === undefined || token.length === 0) return null
  const kind: TriggerKind = token.startsWith('@') ? 'mention' : 'skill'
  return { kind, token, query: token.slice(1) }
}
