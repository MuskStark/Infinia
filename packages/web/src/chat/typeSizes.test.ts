// E244 And (specs/web R127 ③, card R9.3) — the structural half, in the
// read-the-source pattern of styles/scrollbar.test.ts: no chat/ non-test source
// may carry var(--fs-15). The 14px type is the whole column's contract, not a
// per-class spot check; jsdom has no layout, so the class strings are it.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const chatDir = dirname(fileURLToPath(import.meta.url))

function collectSources(root: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) found.push(...collectSources(full))
    else if (/\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')) found.push(full)
  }
  return found
}

describe('chat type sizes (specs/web R127 ③ / E244)', () => {
  it('keeps var(--fs-15) out of chat/ non-test sources', () => {
    const offenders = collectSources(chatDir).filter((file) => readFileSync(file, 'utf8').includes('var(--fs-15)'))
    expect(offenders).toEqual([])
  })
})
