/*
 * Unified-diff text → highlighted rows (third walkthrough, items 1+3): the
 * workspace diff preview and the tool-detail loader both start from a
 * unified diff string and render it through ToolDetail's DiffView, so the
 * parsing lives once here. Header and hunk lines (`---`, `+++`, `@@`) count
 * as context; a leading `+`/`-` (but not the file headers) marks the row.
 */
import type { DiffLine } from './types.js'

export function parseDiffLines(diff: string): DiffLine[] {
  const lines = diff.split('\n')
  // A trailing newline splits into a phantom final row; drop exactly that one.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((text) => {
    if (text.startsWith('+') && !text.startsWith('+++')) return { kind: 'add', text: text.slice(1) }
    if (text.startsWith('-') && !text.startsWith('---')) return { kind: 'remove', text: text.slice(1) }
    return { kind: 'context', text }
  })
}
