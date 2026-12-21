/*
 * packages/ui style entry contract (card V-V, 2026-12-15): jsdom cannot load
 * CSS, so the source registration is pinned as text. A class used only by a
 * component of this package reaches a consumer's generated CSS only when the
 * package's sources are a registered Tailwind source — the toast host's
 * `bottom-4` was missing from real web builds and every toast painted
 * offscreen (computed bottom 0px, toast rect below the viewport).
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

const css = readFileSync(join(here, 'index.css'), 'utf8')

describe('styles/index.css source registration (card V-V)', () => {
  it('registers the vendor dist, which automatic detection skips (gitignored)', () => {
    expect(css).toContain('@source "../../../../vendor/cherry-ui/dist";')
  })

  it("registers this package's own sources, outside every consumer's root", () => {
    expect(css).toContain('@source "../";')
  })
})
