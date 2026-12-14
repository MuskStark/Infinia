import type { TurnInput } from '@infinia/v2-protocol'

/**
 * Session auto-title (specs/turn/SPEC.md R27〔2026-12-03 补〕): an untitled
 * session takes its title from the first `startTurn` input — the input's
 * first line with `@`/`/` reference tokens (mentions, skill references,
 * slash commands) stripped, truncated to 40 code points. A non-empty title
 * is never overwritten; an input with nothing left after stripping yields
 * no title, so a later start can try again.
 */

/** Maximum title length in code points (R27). */
export const AUTO_TITLE_MAX_CHARS = 40

/** The derived title, or `null` when nothing survives the stripping (R27). */
export function deriveSessionTitle(text: string): string | null {
  const firstLine = text.split('\n')[0] ?? ''
  const stripped = firstLine
    .split(/\s+/)
    .filter((token) => token !== '' && !token.startsWith('@') && !token.startsWith('/'))
    .join(' ')
  if (stripped === '') return null
  const chars = Array.from(stripped)
  return chars.length <= AUTO_TITLE_MAX_CHARS ? stripped : chars.slice(0, AUTO_TITLE_MAX_CHARS).join('')
}

/** Applies the rule: empty titles only; `setTitle` fires at most once. */
export function applyAutoTitle(currentTitle: string, input: TurnInput, setTitle: (title: string) => void): void {
  if (currentTitle !== '') return
  const derived = deriveSessionTitle(input.text)
  if (derived !== null) setTitle(derived)
}
