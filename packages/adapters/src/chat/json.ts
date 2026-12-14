/**
 * Narrowing helpers for vendor JSON: every value read from a wire payload
 * passes through these so no `any` and no unchecked index access leaks in.
 */

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

/** Non-negative integer token counts default to 0 when absent/malformed. */
export function tokenCount(value: unknown): number {
  const parsed = asNumber(value)
  return parsed !== null && Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
}

/** Join text pieces with a blank line (system prompts, assistant text). */
export function joinText(parts: readonly string[]): string {
  return parts.join('\n\n')
}
