import type { MemoryEntry } from './keys.js'

/**
 * The injection block (specs/memory/SPEC.md R7): fixed English copy, one line
 * per visible entry oldest-first, capped at 100 entries and 16 KiB including
 * the format lines, with an omission marker when entries were cut. An empty
 * visible universe omits the whole block (the function returns `''`).
 */

export const MEMORY_INJECTION_MAX_ENTRIES = 100
export const MEMORY_INJECTION_MAX_CHARS = 16384

const HEADER_LINES: readonly string[] = [
  '## Memory',
  '',
  'Saved memories, oldest first. Each line starts with the memory id; use the `memory` tool to update or delete them.',
  '',
]

export function buildMemoryPromptBlock(entries: readonly MemoryEntry[]): string {
  if (entries.length === 0) return ''
  const header = HEADER_LINES.join('\n')
  let used = header.length
  const lines: string[] = []
  for (const entry of entries) {
    if (lines.length >= MEMORY_INJECTION_MAX_ENTRIES) break
    const line = `- [${entry.id}] ${entry.text}`
    const pending = entries.length - lines.length - 1
    const marker = pending > 0 ? `\n... (${String(pending)} more memories omitted)` : ''
    if (used + 1 + line.length + marker.length > MEMORY_INJECTION_MAX_CHARS) break
    used += 1 + line.length
    lines.push(line)
  }
  if (lines.length === 0) return ''
  const omitted = entries.length - lines.length
  const tail = omitted > 0 ? `\n... (${String(omitted)} more memories omitted)` : ''
  return header + lines.map((line) => `\n${line}`).join('') + tail
}
