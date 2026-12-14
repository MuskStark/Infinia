import type { JsonValue } from '@infinia/v2-protocol'

/**
 * Repeated-call / doom-loop detection (S-01 R31, 〔2026-12-04 补〕, mirroring
 * ZCode `loop/model-anomaly-fallbacks.md` §四): a per-turn streak over the
 * consecutive executed calls keyed `toolName + stableJson(input)`. Reaching
 * the threshold appends a model-visible `<system-reminder>` to that call's
 * tool result — never a frame, never a hard stop. One reminder per streak
 * run; the streak resets on a different key and on new user input.
 */

/** Consecutive identical executions before the reminder fires (R31). */
export const REPEAT_CALL_THRESHOLD = 3

/**
 * Deterministic JSON serialization: object keys are recursively sorted, so
 * the same logical input always yields the same streak key regardless of the
 * insertion order the model streamed (R31: `stableJson` 必须结构化序列化).
 */
export function stableJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** The R31 comparison key of one executed call. */
export function repeatCallKey(name: string, input: Record<string, JsonValue>): string {
  return `${name}${stableJson(input)}`
}

/** The model-visible reminder appended after the tool's own output (R31). */
export function repeatCallReminder(name: string): string {
  return (
    `<system-reminder>You have called ${name} with identical arguments ` +
    `${REPEAT_CALL_THRESHOLD} times in a row and got the same result. ` +
    'Do not repeat it; change the arguments or take a different approach.' +
    '</system-reminder>'
  )
}

/**
 * The streak state of one active turn: lives for the turn, resets when new
 * user input enters the turn (steer dequeue) and at every turn start.
 */
export class RepeatCallStreak {
  private lastKey: string | null = null
  private count = 0
  private warned = false

  /**
   * Records one executed call in model order. Returns the reminder text when
   * this call first crosses the threshold for the current streak run (the
   * 3rd identical consecutive call); null on every other call.
   */
  record(name: string, input: Record<string, JsonValue>): string | null {
    const key = repeatCallKey(name, input)
    if (key === this.lastKey) {
      this.count += 1
    } else {
      this.lastKey = key
      this.count = 1
      this.warned = false
    }
    if (this.count >= REPEAT_CALL_THRESHOLD && !this.warned) {
      this.warned = true
      return repeatCallReminder(name)
    }
    return null
  }

  /** New user input entering the turn resets the streak (R31). */
  reset(): void {
    this.lastKey = null
    this.count = 0
    this.warned = false
  }
}
