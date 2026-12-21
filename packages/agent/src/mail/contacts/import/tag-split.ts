/**
 * Tag-cell splitting for contact import (specs/mail R13): `"auto"` splits on
 * `,` `;` `|` and any line break; an explicit delimiter splits on that text
 * alone. Fragments are trimmed, empties dropped and deduped preserving the
 * first occurrence (case-sensitive at this level — the plan's tag resolution
 * applies the case-insensitive reuse rule, R15).
 */

/** Splits one tags cell into clean tag names per R13. */
export function splitTagCell(cell: string, delimiter: string): string[] {
  const pieces = delimiter === 'auto' ? cell.split(/[,;|\r\n]+/) : cell.split(delimiter)
  const tags: string[] = []
  for (const piece of pieces) {
    const tag = piece.trim()
    if (tag === '' || tags.includes(tag)) continue
    tags.push(tag)
  }
  return tags
}
