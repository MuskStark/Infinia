import type { ReadFileStateDraft } from '../../internal/read-state.js'
import { sha256Of } from '../../internal/sha256.js'
import type { ToolContext } from '../../types.js'
import { splitLines } from './diff.js'

/**
 * Read-state recording for the file tools (card C9, builtin.md
 * 〔2026-12-04 补〕): assembles the draft the session's map stores for a file
 * whose FULL content the tool already has in hand — the hash covers all of
 * it, even when the model was shown only a window. The `mtimeMs` side-channel
 * is informational (the guard compares content hashes), so a stat failing
 * after a mutation already landed is tolerated instead of failing the tool.
 */
export async function fullViewDraft(
  ctx: ToolContext,
  root: string,
  path: string,
  content: string,
  partial: boolean,
): Promise<ReadFileStateDraft> {
  let mtimeMs: number | undefined
  try {
    const stat = await ctx.ports.fs.stat(root, path)
    mtimeMs = stat?.mtimeMs
  } catch {
    mtimeMs = undefined
  }
  return {
    sha256: sha256Of(content),
    ...(mtimeMs !== undefined ? { mtimeMs } : {}),
    partial,
    lines: splitLines(content).length,
  }
}
